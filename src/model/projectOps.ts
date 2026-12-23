import type { Code, ID, Project, QDocument, DocumentGroup } from './types';
import { SCHEMA_VERSION, LOG_CATEGORIES } from './types';
import { uid, nowIso } from './ids';
import {
  findSibling,
  getChildren,
  getDescendantIds,
  isDescendant,
  placeCode,
  removeCode,
  renumber,
} from './codeTree';
import { nextRootColor, safeColor } from './colors';
import { nextCoderColor } from './coders';
import { normalizeSegments } from './segments';
import { moveSummaries, pruneSummaries } from './summaries';
import { pruneProgress } from './progress';
import { CHANGELOG_LIMIT, pruneChangelog } from './changelog';
import { dropPresent, pruneTombstones } from './tombstones';
import { sanitizeFieldTimes } from './fieldTimes';
import type { OutlineNode } from './outline';
import { t } from '../i18n';

/**
 * Operationen auf Projektebene. Alle Funktionen mutieren das übergebene Projekt
 * und sind dafür gedacht, innerhalb von Immer-`produce` aufgerufen zu werden.
 */

export function createEmptyProject(name: string, author = ''): Project {
  const t = nowIso();
  return {
    schemaVersion: SCHEMA_VERSION,
    id: uid(),
    name,
    memo: '',
    author,
    createdAt: t,
    updatedAt: t,
    codes: {},
    documents: {},
    documentGroups: {},
    segments: {},
    variableNames: [],
    coders: {},
    summaries: {},
    logbook: {},
    changelog: {},
  };
}

export interface NewCodeInput {
  name: string;
  parentId?: ID | null;
  index?: number;
  color?: string;
  description?: string;
  anchorExamples?: string;
  codingRules?: string;
  memo?: string;
}

export function newCode(project: Project, input: NewCodeInput): Code {
  const parentId = input.parentId && project.codes[input.parentId] ? input.parentId : null;
  const t = nowIso();
  const color =
    input.color ??
    (parentId
      ? project.codes[parentId].color
      : nextRootColor(getChildren(project.codes, null).map((c) => c.color)));
  return {
    id: uid(),
    name: input.name.trim() || 'Neuer Code',
    parentId,
    order: 0,
    color,
    description: input.description ?? '',
    anchorExamples: input.anchorExamples ?? '',
    codingRules: input.codingRules ?? '',
    memo: input.memo ?? '',
    createdAt: t,
    updatedAt: t,
  };
}

export function addCode(project: Project, input: NewCodeInput): Code {
  const code = newCode(project, input);
  placeCode(project.codes, code, code.parentId, input.index);
  return project.codes[code.id];
}

/** Löscht einen Code (und ggf. Subcodes) inkl. aller zugehörigen Segmente. */
export function deleteCode(project: Project, id: ID, liftChildren = false): ID[] {
  const removed = removeCode(project.codes, id, liftChildren);
  const set = new Set(removed);
  for (const s of Object.values(project.segments)) if (set.has(s.codeId)) delete project.segments[s.id];
  pruneSummaries(project);
  return removed;
}

export type MergeResult = { ok: true; moved: number } | { ok: false; reason: string };

/**
 * Führt `sourceId` in `targetId` zusammen: Segmente und Subcodes wandern zum
 * Ziel, Memo/Definition werden angehängt, der Quellcode wird gelöscht.
 */
export function mergeCodes(project: Project, sourceId: ID, targetId: ID): MergeResult {
  const source = project.codes[sourceId];
  const target = project.codes[targetId];
  if (!source || !target) return { ok: false, reason: t('Code nicht gefunden.') };
  if (sourceId === targetId) return { ok: false, reason: t('Ein Code kann nicht mit sich selbst zusammengeführt werden.') };
  if (isDescendant(project.codes, sourceId, targetId))
    return { ok: false, reason: t('Ein Code kann nicht in einen seiner eigenen Subcodes zusammengeführt werden.') };

  let moved = 0;
  for (const s of Object.values(project.segments)) {
    if (s.codeId === sourceId) {
      s.codeId = targetId;
      moved++;
    }
  }
  for (const child of getChildren(project.codes, sourceId)) placeCode(project.codes, project.codes[child.id], targetId);

  const appendText = (a: string, b: string, label: string) => {
    if (!b.trim()) return a;
    if (!a.trim()) return b;
    return `${a}\n\n[${label}] ${b}`;
  };
  const label = t('aus „{0}“', [source.name]);
  target.description = appendText(target.description, source.description, label);
  target.anchorExamples = appendText(target.anchorExamples, source.anchorExamples, label);
  target.codingRules = appendText(target.codingRules, source.codingRules, label);
  target.memo = appendText(target.memo, source.memo, label);
  target.updatedAt = nowIso();
  moveSummaries(project, sourceId, targetId, label);

  const parent = source.parentId ?? null;
  delete project.codes[sourceId];
  renumber(project.codes, parent);
  normalizeSegments(project.segments);
  return { ok: true, moved };
}

/** Dupliziert einen Code (optional mit Subcodes) ohne Segmente. Gibt die neue ID zurück. */
export function duplicateCode(project: Project, id: ID, withChildren = true): ID | null {
  const src = project.codes[id];
  if (!src) return null;
  const t = nowIso();
  const copy = (orig: Code, parentId: ID | null, index?: number, rename = false): ID => {
    const c: Code = { ...orig, id: uid(), parentId, name: rename ? `${orig.name} (Kopie)` : orig.name, createdAt: t, updatedAt: t };
    const kids = getChildren(project.codes, orig.id);
    placeCode(project.codes, c, parentId, index);
    if (withChildren) for (const k of kids) copy(k, c.id);
    return c.id;
  };
  const idx = getChildren(project.codes, src.parentId ?? null).findIndex((c) => c.id === id);
  return copy(src, src.parentId ?? null, idx + 1, true);
}

/** Setzt die Farbe eines Codes, optional auch für alle Subcodes. */
export function setCodeColor(project: Project, id: ID, color: string, includeDescendants: boolean): void {
  const ids = includeDescendants ? [id, ...getDescendantIds(project.codes, id)] : [id];
  for (const cid of ids) if (project.codes[cid]) project.codes[cid].color = color;
}

/**
 * Legt eine Gliederung als Codes an. Gleichnamige Geschwister werden
 * wiederverwendet (Zusammenführen statt Duplikate). Gibt die Anzahl neuer Codes zurück.
 */
export function importOutline(project: Project, nodes: OutlineNode[], parentId: ID | null): { created: number; firstId: ID | null } {
  let created = 0;
  let firstId: ID | null = null;
  const walk = (list: OutlineNode[], parent: ID | null) => {
    for (const n of list) {
      let code = findSibling(project.codes, parent, n.name);
      if (!code) {
        code = addCode(project, { name: n.name, parentId: parent, description: n.description });
        created++;
      } else if (n.description && !code.description.trim()) {
        project.codes[code.id].description = n.description;
      }
      if (!firstId) firstId = code.id;
      walk(n.children, code.id);
    }
  };
  walk(nodes, parentId);
  return { created, firstId };
}

export function addDocument(project: Project, name: string, text: string, groupId: ID | null = null): QDocument {
  const now = nowIso();
  const order = Object.values(project.documents).filter((d) => d.groupId === groupId).length;
  const doc: QDocument = {
    id: uid(),
    name: name.trim() || t('Dokument'),
    text: text.replace(/\r\n?/g, '\n'),
    groupId,
    order,
    memo: '',
    variables: {},
    createdAt: now,
    updatedAt: now,
  };
  project.documents[doc.id] = doc;
  return doc;
}

export function deleteDocument(project: Project, id: ID): void {
  delete project.documents[id];
  for (const s of Object.values(project.segments)) if (s.documentId === id) delete project.segments[s.id];
  pruneSummaries(project);
  pruneProgress(project);
}

export function addDocumentGroup(project: Project, name: string): DocumentGroup {
  const g: DocumentGroup = { id: uid(), name, order: Object.keys(project.documentGroups).length };
  project.documentGroups[g.id] = g;
  return g;
}

export function deleteDocumentGroup(project: Project, id: ID, withDocuments: boolean): void {
  delete project.documentGroups[id];
  for (const d of Object.values(project.documents)) {
    if (d.groupId !== id) continue;
    if (withDocuments) deleteDocument(project, d.id);
    else d.groupId = null;
  }
}

export function sortedDocuments(project: Project, groupId: ID | null): QDocument[] {
  return Object.values(project.documents)
    .filter((d) => (d.groupId ?? null) === groupId)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'de', { numeric: true }));
}

export function sortedGroups(project: Project): DocumentGroup[] {
  return Object.values(project.documentGroups).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

/** Alle Dokumente in Anzeigereihenfolge (ungruppierte zuerst, dann nach Gruppen). */
export function allDocumentsOrdered(project: Project): QDocument[] {
  return [...sortedDocuments(project, null), ...sortedGroups(project).flatMap((g) => sortedDocuments(project, g.id))];
}

/** Verschiebt ein Dokument in eine Gruppe an eine Position. */
export function moveDocument(project: Project, id: ID, groupId: ID | null, index?: number): void {
  const doc = project.documents[id];
  if (!doc) return;
  const oldGroup = doc.groupId ?? null;
  const siblings = sortedDocuments(project, groupId).filter((d) => d.id !== id);
  const at = index === undefined ? siblings.length : Math.max(0, Math.min(index, siblings.length));
  siblings.splice(at, 0, doc);
  doc.groupId = groupId;
  siblings.forEach((d, i) => (project.documents[d.id].order = i));
  if (oldGroup !== groupId) sortedDocuments(project, oldGroup).forEach((d, i) => (project.documents[d.id].order = i));
}

const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (x: unknown, fallback = ''): string => (typeof x === 'string' ? x : typeof x === 'number' || typeof x === 'boolean' ? String(x) : fallback);
const finite = (x: unknown, fallback = 0): number => (typeof x === 'number' && Number.isFinite(x) ? x : fallback);
const PROJECT_COLLECTIONS = ['codes', 'documents', 'documentGroups', 'segments', 'coders', 'summaries', 'logbook', 'changelog', 'progress'] as const;
/** Sammlungen, die jede Projektdatei enthält (seit der ersten Version) */
const CORE_COLLECTIONS: readonly string[] = ['codes', 'documents', 'segments'];

/**
 * Grobe Formprüfung einer eingelesenen Projektdatei (Import, gemeinsamer Ordner, Drive), bevor
 * sie repariert wird: Was sich nur durch Wegwerfen von Daten „reparieren“ ließe – etwa ein
 * Dokument ohne Text –, macht die ganze Datei ungültig. Beim Abgleich hieße Reparieren sonst,
 * dass der Text bei allen gelöscht wird.
 */
export function assertProjectShape(p: unknown): asserts p is Project {
  const fail = (detail: string) => {
    throw new Error(t("Die Datei ist beschädigt oder unvollständig ({0}).", [detail]));
  };
  if (!isRecord(p)) return fail('project');
  // Fehlende oder leere (null) Sammlungen nicht stillschweigend durch {} ersetzen: Beim Abgleich sähe
  // sonst alles darin wie gelöscht aus und würde auch bei den anderen Beteiligten entfernt.
  // Nur später hinzugekommene Sammlungen dürfen in älteren Dateien fehlen.
  for (const k of PROJECT_COLLECTIONS) {
    const v = p[k];
    if (v === undefined && !CORE_COLLECTIONS.includes(k)) continue;
    if (!isRecord(v)) fail(k);
  }
  if (p.deleted !== undefined && !isRecord(p.deleted)) fail('deleted');
  for (const [k, d] of Object.entries((p.documents ?? {}) as Record<string, unknown>))
    if (!isRecord(d) || typeof d.text !== 'string') fail(t("Dokument „{0}“ ohne Text", [isRecord(d) ? str(d.name, k) : k]));
  for (const [k, c] of Object.entries((p.codes ?? {}) as Record<string, unknown>)) if (!isRecord(c)) fail(t("Code {0}", [k]));
}

/** Prüft und repariert ein (z. B. importiertes) Projekt. */
export function sanitizeProject(p: Project): Project {
  // Sammlungen: nur einfache Objekte; Einträge, die keine Objekte sind, verwerfen; Kennung = Schlüssel
  for (const k of PROJECT_COLLECTIONS) {
    const coll = (p as unknown as Record<string, unknown>)[k];
    if (!isRecord(coll)) {
      (p as unknown as Record<string, unknown>)[k] = {};
      continue;
    }
    for (const [id, e] of Object.entries(coll)) {
      if (!isRecord(e)) delete coll[id];
      else if (k !== 'progress' && k !== 'changelog') e.id = id;
    }
  }
  p.summaries ??= {}; // (oben gesetzt – für den Typ)
  p.logbook ??= {};
  p.changelog ??= {};
  p.progress ??= {};
  p.name = str(p.name);
  p.variableNames = Array.isArray(p.variableNames) ? p.variableNames.filter((v): v is string => typeof v === 'string') : [];
  for (const c of Object.values(p.coders)) {
    c.name = str(c.name);
    c.color = safeColor(c.color, '#5b6472');
  }
  for (const [k, e] of Object.entries(p.progress)) {
    if (!e || typeof e.documentId !== 'string' || typeof e.coderId !== 'string' || !p.documents?.[e.documentId]) delete p.progress[k];
    else {
      e.id = k;
      e.done = true;
    }
  }
  for (const [k, e] of Object.entries(p.changelog)) {
    if (!e || typeof e.label !== 'string' || typeof e.at !== 'string') delete p.changelog[k];
    else {
      e.id = k;
      e.count = Math.max(1, Number(e.count) || 1);
    }
  }
  if (Object.keys(p.changelog).length > CHANGELOG_LIMIT) pruneChangelog(p);
  for (const [k, e] of Object.entries(p.logbook)) {
    if (!e || typeof e.text !== 'string') delete p.logbook[k];
    else {
      e.id = k;
      if (!LOG_CATEGORIES.includes(e.category)) e.category = 'Sonstiges';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date ?? '')) e.date = (e.createdAt ?? new Date().toISOString()).slice(0, 10);
    }
  }
  p.memo = str(p.memo);
  p.author = str(p.author);
  if (p.deleted !== undefined) {
    if (!p.deleted || typeof p.deleted !== 'object' || Array.isArray(p.deleted)) delete p.deleted;
    else p.deleted = pruneTombstones(dropPresent(p.deleted, p));
  }
  const off = p.encryptionOff;
  if (off !== undefined && (p.encryption || !off || typeof off.keyId !== 'string' || typeof off.proof !== 'string')) delete p.encryptionOff;
  for (const coll of [p.codes, p.documents, p.documentGroups, p.segments, p.summaries, p.logbook] as Record<string, { fieldTimes?: Record<string, string> }>[])
    for (const e of Object.values(coll)) if (e && typeof e === 'object') sanitizeFieldTimes(e);
  for (const c of Object.values(p.codes)) {
    c.name = str(c.name);
    c.description = str(c.description);
    c.anchorExamples = str(c.anchorExamples);
    c.codingRules = str(c.codingRules);
    c.memo = str(c.memo);
    c.order = finite(c.order);
    c.color = safeColor(c.color);
    if (typeof c.parentId !== 'string' || !p.codes[c.parentId]) c.parentId = null;
  }
  for (const g of Object.values(p.documentGroups)) {
    g.name = str(g.name);
    g.order = finite(g.order);
  }
  // Zyklen auflösen
  for (const c of Object.values(p.codes)) {
    const seen = new Set<ID>([c.id]);
    let cur = c.parentId;
    while (cur) {
      // nur lösen, wenn der Weg zu diesem Code selbst zurückführt; wer bloß unter einem Kreis hängt, bleibt, wo er ist
      if (cur === c.id) c.parentId = null;
      if (seen.has(cur)) break;
      seen.add(cur);
      cur = p.codes[cur]?.parentId ?? null;
    }
  }
  for (const d of Object.values(p.documents)) {
    d.name = str(d.name);
    d.text = str(d.text); // eingelesene Dateien ohne Text weist assertProjectShape vorher ab
    d.memo = str(d.memo);
    d.order = finite(d.order);
    const vars: Record<string, string> = {};
    if (isRecord(d.variables)) for (const [k, v] of Object.entries(d.variables)) if (typeof v === 'string' || typeof v === 'number') vars[k] = String(v);
    d.variables = vars;
    if (typeof d.groupId !== 'string' || !p.documentGroups[d.groupId]) d.groupId = null;
    if (d.original !== undefined) {
      const o = d.original;
      if (!o || o.kind !== 'pdf' || typeof o.name !== 'string') delete d.original;
      else o.size = Number(o.size) || 0;
    }
    if (d.media !== undefined) {
      const m = d.media;
      if (!m || typeof m.name !== 'string' || (m.kind !== 'audio' && m.kind !== 'video')) delete d.media;
      else {
        m.type = typeof m.type === 'string' ? m.type : '';
        m.size = Number(m.size) || 0;
      }
    }
  }
  for (const s of Object.values(p.segments)) {
    const doc = p.documents[s.documentId];
    if (!doc || !p.codes[s.codeId] || s.end <= s.start) {
      delete p.segments[s.id];
      continue;
    }
    s.comment = str(s.comment);
    if (s.coderId !== undefined && typeof s.coderId !== 'string') delete s.coderId;
    for (const f of ['paraphrase', 'generalization', 'reduction'] as const) if (s[f] !== undefined && typeof s[f] !== 'string') delete s[f];
    if (s.weight !== undefined) {
      if (typeof s.weight !== 'number' || !Number.isFinite(s.weight)) delete s.weight;
      else s.weight = Math.max(0, Math.min(100, Math.round(s.weight)));
    }
    // Codierung einer nicht (mehr) eingetragenen Person → Platzhalter anlegen
    if (s.coderId && !p.coders[s.coderId])
      p.coders[s.coderId] = { id: s.coderId, name: t('Person {0}', [s.coderId.slice(0, 4)]), color: nextCoderColor(p) };
    if (!Number.isFinite(s.start) || !Number.isFinite(s.end)) {
      delete p.segments[s.id];
      continue;
    }
    s.start = Math.max(0, Math.min(s.start, doc.text.length));
    s.end = Math.max(s.start, Math.min(s.end, doc.text.length));
    if (s.end <= s.start) delete p.segments[s.id];
  }
  for (const [k, sum] of Object.entries(p.summaries)) {
    if (!sum || typeof sum.text !== 'string') delete p.summaries[k];
    else {
      sum.codeId ??= null;
      sum.id = k;
    }
  }
  pruneSummaries(p);
  if (p.speakerRoles !== undefined) {
    const roles = p.speakerRoles && typeof p.speakerRoles === 'object' ? p.speakerRoles : {};
    for (const [k, v] of Object.entries(roles)) if (v !== 'interviewer' && v !== 'respondent') delete roles[k];
    if (Object.keys(roles).length) p.speakerRoles = roles;
    else delete p.speakerRoles;
  }
  if (p.codebookLock !== undefined && !(p.codebookLock && typeof p.codebookLock.by === 'string')) delete p.codebookLock;
  const enc = p.encryption;
  if (
    enc !== undefined &&
    !(enc && typeof enc.keyId === 'string' && enc.kdf?.name === 'PBKDF2' && typeof enc.kdf.salt === 'string' && enc.kdf.iterations > 0)
  )
    delete p.encryption;
  p.schemaVersion = SCHEMA_VERSION;
  return p;
}
