import { codebookChanged, mayEditCodebook } from '../model/codebookLock';
import { recordChange } from '../model/changelog';
import { ensureCoder } from '../model/coders';
import { getCoderIdentity } from '../io/participant';
import type { QueryMode, VarCondition } from '../model/query';
import { create } from 'zustand';
import { produce, setAutoFreeze } from 'immer';
import type { ID, Project } from '../model/types';
import { nowIso, uid } from '../model/ids';
import { loadUiPref, rememberLastProject, saveUiPref } from '../io/persistence';
import { mergeProjects } from '../model/merge';
import { carryTombstones } from '../model/tombstones';
import { collectMediaGarbage } from './mediaGc';
import { stampChanges } from '../model/fieldTimes';
import { diffHunks, mapPosition } from '../model/textDiff';
import { t as tr } from '../i18n';

setAutoFreeze(true);

const narrowScreen = () => typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 1000px)').matches;

export type ViewKind =
  | 'document'
  | 'codebook'
  | 'retrieval'
  | 'matrix'
  | 'themes'
  | 'mayring'
  | 'cooccurrence'
  | 'map'
  | 'search'
  | 'memos'
  | 'agreement';

export type Selection =
  | { kind: 'code'; id: ID }
  | { kind: 'segment'; id: ID }
  | { kind: 'document'; id: ID }
  | { kind: 'project' }
  | null;

export interface PendingSelection {
  documentId: ID;
  start: number;
  end: number;
  /** Bildschirmposition für das Schnellcodier-Fenster */
  rect?: { left: number; top: number; bottom: number; right: number };
  /** Text des Dokuments, auf den sich die Positionen beziehen (wird bei Textänderungen nachgeführt) */
  docText?: string;
  /**
   * Touch: Die Markierung des Systems steht noch (mit ihren Anfassern). Die App zeichnet dann keine
   * eigene Hervorhebung – jeder Umbau des Textes würde die Markierung aufheben.
   */
  native?: boolean;
}

export interface RetrievalFilter {
  codeIds: ID[];
  documentIds: ID[] | null; // null = alle
  includeSubcodes: boolean;
  text: string;
  /** nur Segmente mit mindestens diesem Gewicht (0 = alle, auch ungewichtete) */
  minWeight: number;
  /** Verknüpfung der gewählten Codes (ODER / UND …) */
  mode: QueryMode;
  /** Codes, deren Segmente ausgeschlossen werden (NICHT) */
  excludeCodeIds: ID[];
  /** Fallauswahl über Dokumentvariablen (alle Bedingungen müssen gelten) */
  variables: VarCondition[];
}

export interface SearchState {
  mode: 'search' | 'words';
  /** Eingabefeld; gesucht wird nach `submitted` */
  query: string;
  submitted: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
  /** Was beim Autocodieren codiert wird */
  scope: 'hit' | 'sentence' | 'paragraph';
  skipInterviewer: boolean;
  kwic: boolean;
  /** abgewählte Treffer („Dokument:Position“) */
  excluded: string[];
}

export type HighlightMode = 'all' | 'selected' | 'none';

export interface HistoryEntry {
  project: Project;
  label: string;
  key?: string;
  time: number;
  /**
   * Noch einzurechnende Übernahmen aus dem Abgleich (je Übernahme: Stand davor → zusammengeführter
   * Stand). Sie werden erst beim Rückgängig/Wiederholen bzw. nach und nach im Hintergrund
   * eingerechnet – alle Schritte auf einmal blockierten bei großen Projekten die Oberfläche.
   */
  rebases?: { base: Project; merged: Project }[];
}

export interface Toast {
  id: string;
  text: string;
  kind: 'info' | 'success' | 'error';
  undo?: boolean;
  /** Rückgängig-Schritt, den „Rückgängig“ in dieser Meldung zurücknimmt – nur solange er der letzte ist */
  undoEntry?: HistoryEntry;
  /** zusätzliche Schaltfläche, z. B. „Jetzt aktualisieren“ */
  action?: { label: string; run: () => void };
  /** bleibt stehen, bis sie geschlossen wird – neuere Meldungen verdrängen sie nicht */
  sticky?: boolean;
  /** Vorgang läuft noch: Meldung hat keinen Schließen-Knopf */
  busy?: boolean;
}

export type SaveState = 'saved' | 'pending' | 'saving' | 'error';

export interface AppState {
  project: Project | null;
  past: HistoryEntry[];
  future: HistoryEntry[];
  saveState: SaveState;

  view: ViewKind;
  activeDocumentId: ID | null;
  selection: Selection;
  pending: PendingSelection | null;
  /** Kurzzeitig hervorgehobenes Segment / Scrollziel im Dokument */
  focusTarget: { documentId: ID; start: number; end: number; nonce: number } | null;
  collapsed: Record<ID, true>;
  collapsedGroups: Record<ID, true>;
  codeFilter: string;
  editingCodeId: ID | null;
  recentCodeIds: ID[];
  showNumbers: boolean;
  /** Beiträge der Interviewenden im Dokument abblenden */
  dimInterviewer: boolean;
  highlightMode: HighlightMode;
  fontSize: number;
  hoverSegmentId: ID | null;
  retrieval: RetrievalFilter;
  /** Sichtbare Codierungen: null = alle, sonst nur die dieser Personen (unabhängiges Codieren) */
  coderFilter: ID[] | null;
  /** Mehrfachauswahl im Codebaum (mindestens zwei Codes; im Auswahlmodus auch einer) */
  codeMulti: ID[];
  /** Textsuche: bleibt beim Wechsel der Ansicht erhalten (Treffer ansehen und zurück) */
  search: SearchState;
  /** Auswahlmodus: Antippen wählt Codes aus bzw. ab (Tablet) */
  codeSelectMode: boolean;
  inspectorOpen: boolean;
  toasts: Toast[];
}

const HISTORY_LIMIT = 200;
const COALESCE_MS = 1500;

const initialUi = {
  view: 'document' as ViewKind,
  activeDocumentId: null,
  selection: null,
  pending: null,
  focusTarget: null,
  collapsed: {},
  collapsedGroups: {},
  codeFilter: '',
  editingCodeId: null,
  recentCodeIds: [],
  hoverSegmentId: null,
  retrieval: { codeIds: [], documentIds: null, includeSubcodes: true, text: '', minWeight: 0, mode: 'any' as QueryMode, excludeCodeIds: [], variables: [] },
  coderFilter: null as ID[] | null,
  codeMulti: [] as ID[],
  codeSelectMode: false,
  search: { mode: 'search', query: '', submitted: '', caseSensitive: false, wholeWord: false, regex: false, scope: 'sentence', skipInterviewer: false, kwic: false, excluded: [] } as SearchState,
};

export const useStore = create<AppState>()(() => ({
  project: null,
  past: [],
  future: [],
  saveState: 'saved',
  ...initialUi,
  showNumbers: loadGlobal('showNumbers', true),
  dimInterviewer: loadGlobal('dimInterviewer', false),
  highlightMode: loadGlobal<HighlightMode>('highlightMode', 'all'),
  fontSize: loadGlobal('fontSize', 15),
  inspectorOpen: loadGlobal('inspectorOpen', true) && !narrowScreen(),
  toasts: [],
}));

function loadGlobal<T>(key: string, fallback: T): T {
  return loadUiPref('global', key, fallback);
}

export function setGlobalPref<K extends 'showNumbers' | 'highlightMode' | 'fontSize' | 'inspectorOpen' | 'dimInterviewer'>(
  key: K,
  value: AppState[K],
) {
  useStore.setState({ [key]: value } as Partial<AppState>);
  saveUiPref('global', key, value);
}

const get = () => useStore.getState();
const setState = useStore.setState;

/* ------------------------------------------------------------------ */
/* Projekt öffnen / schließen                                          */
/* ------------------------------------------------------------------ */

export function openProject(project: Project) {
  const docs = Object.values(project.documents).sort((a, b) => a.order - b.order);
  const lastDoc = loadUiPref<string | null>(project.id, 'activeDocument', null);
  setState({
    project,
    past: [],
    future: [],
    saveState: 'saved',
    ...initialUi,
    collapsed: loadUiPref(project.id, 'collapsed', {}),
    collapsedGroups: loadUiPref(project.id, 'collapsedGroups', {}),
    coderFilter: loadUiPref<ID[] | null>(project.id, 'coderFilter', null),
    recentCodeIds: loadUiPref<ID[]>(project.id, 'recent', []).filter((id) => project.codes[id]),
    activeDocumentId: lastDoc && project.documents[lastDoc] ? lastDoc : docs[0]?.id ?? null,
    selection: { kind: 'project' },
  });
  rememberLastProject(project.id);
}

export function closeProject() {
  setState({ project: null, past: [], future: [], ...initialUi });
  rememberLastProject(null);
  // Aufnahmen/PDFs gelöschter Dokumente erst jetzt entfernen (Rückgängig ist nicht mehr möglich)
  void collectMediaGarbage().catch(() => undefined);
}

/* ------------------------------------------------------------------ */
/* Änderungen mit Undo/Redo                                            */
/* ------------------------------------------------------------------ */

export interface UpdateOptions {
  /** Aufeinanderfolgende Änderungen mit gleichem Schlüssel werden zu einem Undo-Schritt zusammengefasst. */
  coalesceKey?: string;
  /** Zusammenfassen auch nach Ablauf des Zeitfensters (z. B. Anlegen + Benennen eines Codes). */
  coalesceAlways?: boolean;
}

/** Führt eine Projektänderung durch und legt einen Undo-Schritt an. */
export function update(label: string, recipe: (draft: Project) => void, opts: UpdateOptions = {}): boolean {
  const { project, past } = get();
  if (!project) return false;
  const next = produce(project, (draft) => {
    recipe(draft);
  });
  lastCommit = null;
  if (next === project) return false;
  // gesperrtes Kategoriensystem: Änderungen an Codes nur durch die sperrende Person
  const lock = project.codebookLock;
  if (lock && !mayEditCodebook(lock, getCoderIdentity().id) && codebookChanged(project.codes, next.codes)) {
    toast(tr("Das Kategoriensystem ist gesperrt (von {0}). Codieren ist weiterhin möglich.", [lock.byName || tr('der Projektleitung')]), 'error', { ms: 5000 });
    return false;
  }
  const iso = nowIso();
  const stamped0 = produce(next, (d) => {
    d.updatedAt = iso;
    // Änderungszeitpunkt je Objekt und Feld: entscheidet, wenn zwei Personen dasselbe ändern
    stampChanges(project, next, d, iso);
    // Änderungsverlauf: wer hat wann was geändert
    recordChange(d, ensureCoder(d, getCoderIdentity()).id, label);
  });
  // Löschmarken fortschreiben: was dieser Schritt entfernt hat, soll beim Abgleich nicht zurückkommen
  const stamped = carryTombstones(project, stamped0);
  const now = Date.now();
  const last = past[past.length - 1];
  let newPast = past;
  const merge =
    !!opts.coalesceKey && !!last && last.key === opts.coalesceKey && (opts.coalesceAlways || now - last.time < COALESCE_MS);
  if (!merge) {
    newPast = [...past, { project, label, key: opts.coalesceKey, time: now }];
    if (newPast.length > HISTORY_LIMIT) newPast = newPast.slice(newPast.length - HISTORY_LIMIT);
  } else {
    newPast = [...past.slice(0, -1), { ...last, label: opts.coalesceAlways ? label : last.label, time: now }];
  }
  setState({ project: stamped, past: newPast, future: [], saveState: 'pending' });
  lastCommit = { entry: newPast[newPast.length - 1], at: now };
  sanitizeUi();
  return true;
}

/**
 * Fasst mehrere Änderungen zu einem Rückgängig-Schritt zusammen (z. B. Codierungen und den
 * Logbuch-Eintrag dazu) – sonst nähme „Rückgängig“ nur die letzte davon zurück.
 */
export function updateGroup(label: string, run: () => void) {
  const before = get();
  run();
  const after = get();
  if (!before.project || after.project?.id !== before.project.id || after.past === before.past) return;
  const entry: HistoryEntry = { project: before.project, label, time: Date.now() };
  setState({ past: [...before.past, entry].slice(-HISTORY_LIMIT) });
  lastCommit = { entry, at: entry.time };
}

/**
 * Zuletzt erfolgreich angelegter Rückgängig-Schritt. Eine Meldung mit „Rückgängig“ bindet sich an
 * ihn: Der Knopf nimmt genau diesen Schritt zurück und verschwindet, sobald ein neuerer folgt.
 * Wurde eine Änderung abgelehnt (z. B. gesperrtes Kategoriensystem), gibt es keinen Schritt – und
 * keine Erfolgsmeldung.
 */
let lastCommit: { entry: HistoryEntry; at: number } | null = null;

/**
 * Ändert eine Projekteinstellung, die nicht rückgängig gemacht werden soll
 * (z. B. Verschlüsselung): Sie wird auch in alle Rückgängig-/Wiederholen-Stände
 * übernommen, damit Strg+Z sie nicht versehentlich zurücksetzt.
 */
export function updateSetting(recipe: (draft: Project) => void) {
  const { project, past, future } = get();
  if (!project) return;
  const apply = (p: Project) => produce(p, recipe);
  const next = apply(project);
  if (next === project) return;
  setState({
    project: produce(next, (d) => {
      d.updatedAt = nowIso();
    }),
    past: past.map((e) => ({ ...e, project: apply(e.project) })),
    future: future.map((e) => ({ ...e, project: apply(e.project) })),
    saveState: 'pending',
  });
}

/**
 * Ersetzt den gesamten Projektinhalt (z. B. Wiederherstellen einer Sicherung
 * oder Übernahme einer synchronisierten Version) als rückgängig machbaren Schritt.
 * Die Projekt-ID bleibt erhalten.
 */
export function replaceProject(label: string, next: Project, opts: { undoable?: boolean } = {}) {
  const { project, past } = get();
  if (!project) return;
  // Die Verschlüsselung gehört zum Projekt, nicht zum wiederhergestellten Stand: Eine Sicherung von
  // vor dem Einschalten (oder vor einem Passwortwechsel) darf sie nicht aus- oder zurückschalten.
  const replacement = carryTombstones(
    project,
    // ebenso die Sperre des Kategoriensystems: eine Sicherung von vor dem Sperren hebt sie nicht auf
    { ...next, id: project.id, encryption: project.encryption, encryptionOff: project.encryptionOff, codebookLock: project.codebookLock },
    { revive: true },
  );
  if (opts.undoable === false) {
    setState({ project: replacement, saveState: 'pending' });
  } else {
    const newPast = [...past, { project, label, time: Date.now() }].slice(-HISTORY_LIMIT);
    setState({ project: replacement, past: newPast, future: [], saveState: 'pending' });
    lastCommit = { entry: newPast[newPast.length - 1], at: Date.now() };
  }
  sanitizeUi();
}

/** Höchstzahl der Rückgängig-Schritte, die nach einer Synchronisation erhalten bleiben. */
const REBASE_LIMIT = 50;

/**
 * Übernimmt einen von außen (Google Drive, gemeinsamer Ordner) zusammengeführten Stand.
 *
 * Damit Strg+Z danach nur die EIGENEN Schritte zurücknimmt und nicht die Arbeit
 * anderer, werden die übernommenen Änderungen in jeden gespeicherten älteren
 * Stand eingerechnet (Drei-Wege-Zusammenführung mit `base` = lokaler Stand
 * vor der Übernahme). Ohne `base` bzw. bei Fehlern wird der Verlauf geleert.
 */
export function applyExternalProject(next: Project, base?: Project) {
  const { project, past, future } = get();
  if (!project) return;
  const merged = { ...next, id: project.id };
  let newPast: HistoryEntry[] = [];
  let newFuture: HistoryEntry[] = [];
  if (base && base === project) {
    // nur vormerken (siehe HistoryEntry.rebases); dieselben Einträge bleiben bestehen
    const step = { base, merged };
    newPast = past.slice(-REBASE_LIMIT);
    newFuture = future.slice(-REBASE_LIMIT);
    for (const e of [...newPast, ...newFuture]) e.rebases = [...(e.rebases ?? []), step];
    scheduleRebase();
  }
  setState({ project: merged, past: newPast, future: newFuture, saveState: 'pending' });
  sanitizeUi();
}

/**
 * Stand eines Rückgängig-Eintrags mit allen vorgemerkten Übernahmen. Eigene ältere Stände: Löschmarken
 * nicht anwenden, sonst ließe sich ein Löschen nicht mehr zurücknehmen. Null, wenn das Einrechnen
 * scheitert (dann lieber nicht zurücknehmen, als die Arbeit anderer zu verwerfen).
 */
function resolveEntry(e: HistoryEntry, id: ID, max = Infinity): Project | null {
  let n = 0;
  try {
    while (e.rebases?.length && n++ < max) {
      const [r, ...rest] = e.rebases;
      e.project = { ...mergeProjects(r.base, e.project, r.merged, { tombstones: false }).merged, id };
      e.rebases = rest.length ? rest : undefined;
    }
    return e.project;
  } catch (err) {
    console.warn('Rückgängig-Stand konnte nicht angepasst werden', err);
    return null;
  }
}

/** Vorgemerkte Übernahmen nach und nach im Hintergrund einrechnen (je Schritt eine) */
let rebaseTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleRebase() {
  if (rebaseTimer || typeof setTimeout === 'undefined') return;
  rebaseTimer = setTimeout(() => {
    rebaseTimer = null;
    const { project, past, future } = get();
    if (!project) return;
    // neueste zuerst: die werden am ehesten zurückgenommen
    const pending = [...past].reverse().concat([...future].reverse()).find((e) => e.rebases?.length);
    if (!pending) return;
    if (resolveEntry(pending, project.id, 1) === null) pending.rebases = undefined;
    scheduleRebase();
  }, 40);
}

function unableToUndo() {
  toast(tr("Dieser Schritt lässt sich nach dem Abgleich nicht mehr zurücknehmen."), 'error', { ms: 5000 });
}

/** Verwirft den letzten Undo-Schritt stillschweigend, wenn `key` passt (z. B. leer angelegter Code). */
export function revertLast(key: string): boolean {
  const { past } = get();
  const last = past[past.length - 1];
  if (!last || last.key !== key) return false;
  const { project } = get();
  const target = project ? resolveEntry(last, project.id) : last.project;
  if (!target) return false;
  setState({ project: project ? carryTombstones(project, target, { revive: true }) : target, past: past.slice(0, -1), saveState: 'pending' });
  sanitizeUi();
  return true;
}

export function canUndo() {
  return get().past.length > 0;
}

/**
 * Rückgängig/Wiederholen dürfen das von jemand anderem gesperrte Kategoriensystem nicht ändern
 * (die Sperre kann nach dem Schritt per Abgleich eingetroffen sein). Liefert false mit Hinweis.
 */
function historyAllowed(project: Project, target: Project): boolean {
  const lock = project.codebookLock;
  if (!lock || mayEditCodebook(lock, getCoderIdentity().id) || !codebookChanged(project.codes, target.codes)) return true;
  toast(tr("Dieser Schritt ändert das gesperrte Kategoriensystem (gesperrt von {0}) und kann nicht zurückgenommen werden.", [lock.byName || tr('der Projektleitung')]), 'error', {
    ms: 6000,
  });
  return false;
}

/** Projekteinstellungen, die Rückgängig/Wiederholen nie verändern */
const keepSettings = (project: Project, target: Project): Project =>
  target.codebookLock === project.codebookLock && target.encryption === project.encryption && target.encryptionOff === project.encryptionOff
    ? target
    : { ...target, codebookLock: project.codebookLock, encryption: project.encryption, encryptionOff: project.encryptionOff };

export function undo() {
  const { project, past, future } = get();
  if (!project || !past.length) return;
  const entry = past[past.length - 1];
  const target = resolveEntry(entry, project.id);
  if (!target) return unableToUndo();
  if (!historyAllowed(project, target)) return;
  setState({
    // wiederhergestellte Objekte gelten als frisch geändert: so bleibt das Zurücknehmen eines Löschens auch bei anderen bestehen
    project: carryTombstones(project, keepSettings(project, target), { revive: true }),
    past: past.slice(0, -1),
    future: [...future, { project, label: entry.label, time: Date.now() }],
    saveState: 'pending',
  });
  sanitizeUi();
  toast(tr("Rückgängig: {0}", [entry.label]), 'info', { ms: 1800 });
}

export function redo() {
  const { project, past, future } = get();
  if (!project || !future.length) return;
  const entry = future[future.length - 1];
  const target = resolveEntry(entry, project.id);
  if (!target) return unableToUndo();
  if (!historyAllowed(project, target)) return;
  setState({
    project: carryTombstones(project, keepSettings(project, target), { revive: true }),
    future: future.slice(0, -1),
    past: [...past, { project, label: entry.label, time: Date.now() }],
    saveState: 'pending',
  });
  sanitizeUi();
  toast(tr("Wiederhergestellt: {0}", [entry.label]), 'info', { ms: 1800 });
}

export function undoLabel(): string | null {
  const p = get().past;
  return p.length ? p[p.length - 1].label : null;
}

export function redoLabel(): string | null {
  const f = get().future;
  return f.length ? f[f.length - 1].label : null;
}

/** Entfernt UI-Verweise auf gelöschte Objekte. */
function sanitizeUi() {
  const s = get();
  const p = s.project;
  if (!p) return;
  const patch: Partial<AppState> = {};
  const sel = s.selection;
  if (sel) {
    const gone =
      (sel.kind === 'code' && !p.codes[sel.id]) ||
      (sel.kind === 'segment' && !p.segments[sel.id]) ||
      (sel.kind === 'document' && !p.documents[sel.id]);
    if (gone) patch.selection = null;
  }
  if (s.activeDocumentId && !p.documents[s.activeDocumentId]) {
    const first = Object.values(p.documents).sort((a, b) => a.order - b.order)[0];
    patch.activeDocumentId = first?.id ?? null;
  }
  if (s.pending) {
    const doc = p.documents[s.pending.documentId];
    if (!doc) patch.pending = null;
    else if (s.pending.docText !== undefined && s.pending.docText !== doc.text) {
      // Text geändert (Bearbeiten, Rückgängig, Abgleich): Markierung mitführen, sonst zeigte sie auf andere Wörter
      const hunks = diffHunks(s.pending.docText, doc.text);
      const start = mapPosition(hunks, s.pending.start, false);
      const end = mapPosition(hunks, s.pending.end, true);
      patch.pending = end > start ? { ...s.pending, start, end, docText: doc.text, rect: undefined } : null;
    }
  }
  if (s.editingCodeId && !p.codes[s.editingCodeId]) patch.editingCodeId = null;
  const recent = s.recentCodeIds.filter((id) => p.codes[id]);
  if (recent.length !== s.recentCodeIds.length) patch.recentCodeIds = recent;
  const multi = s.codeMulti.filter((id) => p.codes[id]);
  if (multi.length !== s.codeMulti.length) patch.codeMulti = multi.length > 1 || s.codeSelectMode ? multi : [];
  const rc = s.retrieval.codeIds.filter((id) => p.codes[id]);
  const rx = s.retrieval.excludeCodeIds.filter((id) => p.codes[id]);
  // Bedingungen zu Variablen, die es nicht mehr gibt, würden stillschweigend nichts finden
  const rv = s.retrieval.variables.filter((v) => p.variableNames.includes(v.name));
  // gelöschte Dokumente ebenso; war es das letzte gewählte, gelten wieder alle
  const chosen = s.retrieval.documentIds;
  const kept = chosen?.filter((id) => p.documents[id]) ?? null;
  const rd = kept && !kept.length && chosen!.length ? null : kept;
  if (rd?.length !== chosen?.length) patch.retrieval = { ...s.retrieval, documentIds: rd };
  if (rc.length !== s.retrieval.codeIds.length || rx.length !== s.retrieval.excludeCodeIds.length || rv.length !== s.retrieval.variables.length)
    patch.retrieval = { ...s.retrieval, documentIds: rd, codeIds: rc, excludeCodeIds: rx, variables: rv };
  if (Object.keys(patch).length) setState(patch);
}

/* ------------------------------------------------------------------ */
/* UI-Helfer                                                           */
/* ------------------------------------------------------------------ */

export function setView(view: ViewKind) {
  setState({ view });
}

/** `open`: Detailbereich auch auf schmalen Bildschirmen aufklappen – wenn er das eigentliche Ziel des Klicks ist */
export function select(selection: Selection, opts: { keepMulti?: boolean; open?: boolean } = {}) {
  setState({
    selection,
    // auf schmalen Bildschirmen (Schublade) nicht bei jeder Auswahl aufklappen
    inspectorOpen: selection && (opts.open || !narrowScreen()) ? true : get().inspectorOpen,
    codeMulti: opts.keepMulti ? get().codeMulti : [],
    codeSelectMode: opts.keepMulti ? get().codeSelectMode : false,
  });
}

export function setCodeMulti(ids: ID[]) {
  const mode = get().codeSelectMode;
  setState({ codeMulti: ids.length > 1 || (mode && ids.length) ? ids : [], codeSelectMode: mode && ids.length > 0 });
}

/** Auswahlmodus (Tablet): Antippen wählt Codes aus; beendet mit „Fertig“ oder Esc. */
export function setCodeSelectMode(on: boolean, firstId?: ID) {
  setState({ codeSelectMode: on, codeMulti: on && firstId ? [firstId] : on ? get().codeMulti : [] });
}

export function openDocument(id: ID, focus?: { start: number; end: number }) {
  const p = get().project;
  if (!p?.documents[id]) return;
  setState({
    activeDocumentId: id,
    view: 'document',
    pending: get().pending?.documentId === id ? get().pending : null,
    focusTarget: focus ? { documentId: id, ...focus, nonce: Date.now() } : get().focusTarget,
  });
  saveUiPref(p.id, 'activeDocument', id);
}

export function showSegment(segmentId: ID) {
  const s = get().project?.segments[segmentId];
  if (!s) return;
  openDocument(s.documentId, { start: s.start, end: s.end });
  select({ kind: 'segment', id: segmentId });
}

export function setPending(pending: PendingSelection | null) {
  const text = pending ? get().project?.documents[pending.documentId]?.text : undefined;
  setState({ pending: pending && text !== undefined ? { ...pending, docText: text } : pending });
}

export function toggleCollapsed(id: ID, value?: boolean) {
  const { collapsed, project } = get();
  const next = { ...collapsed };
  const shouldCollapse = value ?? !next[id];
  if (shouldCollapse) next[id] = true;
  else delete next[id];
  setState({ collapsed: next });
  if (project) saveUiPref(project.id, 'collapsed', next);
}

export function setCollapsedAll(ids: ID[], collapsedValue: boolean) {
  const { collapsed, project } = get();
  const next = { ...collapsed };
  for (const id of ids) {
    if (collapsedValue) next[id] = true;
    else delete next[id];
  }
  setState({ collapsed: next });
  if (project) saveUiPref(project.id, 'collapsed', next);
}

export function replaceCollapsed(next: Record<ID, true>) {
  setState({ collapsed: next });
  const p = get().project;
  if (p) saveUiPref(p.id, 'collapsed', next);
}

export function toggleGroupCollapsed(id: ID) {
  const { collapsedGroups, project } = get();
  const next = { ...collapsedGroups };
  if (next[id]) delete next[id];
  else next[id] = true;
  setState({ collapsedGroups: next });
  if (project) saveUiPref(project.id, 'collapsedGroups', next);
}

export function pushRecentCode(id: ID) {
  const { recentCodeIds, project } = get();
  const next = [id, ...recentCodeIds.filter((x) => x !== id)].slice(0, 8);
  setState({ recentCodeIds: next });
  if (project) saveUiPref(project.id, 'recent', next);
}

export function setCoderFilter(filter: ID[] | null) {
  setState({ coderFilter: filter && filter.length ? filter : null });
  const p = get().project;
  if (p) saveUiPref(p.id, 'coderFilter', filter && filter.length ? filter : null);
}

export function setSearch(patch: Partial<SearchState>) {
  setState({ search: { ...get().search, ...patch } });
}

export function setRetrieval(patch: Partial<RetrievalFilter>) {
  setState({ retrieval: { ...get().retrieval, ...patch } });
}

/**
 * Segmentliste für eine neue Frage öffnen (aus Codebaum, Detailbereich, Matrix …): Alle übrigen
 * Filter – Gewicht, Dokumente, NICHT-Codes, Variablen, Textsuche – beginnen neu. Sonst zeigte die
 * Liste weniger Segmente als angekündigt, weil ein früherer Filter noch galt.
 */
export function openRetrieval(patch: Partial<RetrievalFilter>) {
  setState({ retrieval: { ...initialUi.retrieval, ...patch }, view: 'retrieval' });
}

/** Zeigt eine Meldung; `ms: 0` lässt sie stehen, bis sie geschlossen wird. Ergebnis: ihre Kennung (für dismissToast). */
export function toast(
  text: string,
  kind: Toast['kind'] = 'info',
  opts: { undo?: boolean; ms?: number; action?: Toast['action'] } = {},
): string | null {
  let undoEntry: HistoryEntry | undefined;
  if (opts.undo) {
    // Erfolgsmeldung mit „Rückgängig“ nur, wenn die Aktion eben tatsächlich einen Schritt angelegt hat
    if (!lastCommit || Date.now() - lastCommit.at > 2000) return null;
    undoEntry = lastCommit.entry;
  }
  const ms = opts.ms ?? (opts.undo ? 5000 : opts.action ? 10000 : 2500);
  const t: Toast = { id: uid(), text, kind, undo: opts.undo, undoEntry, action: opts.action, sticky: ms === 0 };
  // höchstens zwei vorübergehende Meldungen; stehen bleibende gehen dadurch nicht verloren
  const old = get().toasts;
  const lastPassing = old.filter((x) => !x.sticky).slice(-1)[0];
  setState({ toasts: [...old.filter((x) => x.sticky || x === lastPassing), t] });
  if (ms > 0) setTimeout(() => dismissToast(t.id), ms);
  return t.id;
}

/** Fortschrittsmeldung für Vorgänge, die dauern können; erscheint erst nach einem Augenblick. */
export function showProgress(delay = 400) {
  const id = uid();
  let text = '';
  let shown = false;
  const render = () => {
    const rest = get().toasts.filter((x) => x.id !== id);
    setState({ toasts: [...rest, { id, text, kind: 'info', sticky: true, busy: true }] });
  };
  const timer = setTimeout(() => {
    shown = true;
    render();
  }, delay);
  return {
    update(next: string) {
      text = next;
      if (shown) render();
    },
    done() {
      clearTimeout(timer);
      shown = false;
      dismissToast(id);
    },
  };
}

export function dismissToast(id: string) {
  setState({ toasts: get().toasts.filter((t) => t.id !== id) });
}
