import type { Code, ID, LogCategory, LogEntry, MediaRef, OriginalRef, Project } from '../model/types';
import { nowIso, uid } from '../model/ids';
import { nextRootColor } from '../model/colors';
import { ensureCoder, UNASSIGNED } from '../model/coders';
import { getCoderIdentity, setParticipantName } from '../io/participant';
import * as tree from '../model/codeTree';
import * as ops from '../model/projectOps';
import { absorbNeighbours, addSegment, segmentAdder, adjustSegmentsForEdit, clipText, joinAnalysis, makeSegment, maxWeight, normalizeSegments, paragraphLabel, recodeSegment, splitParagraphs, trimRange } from '../model/segments';
import type { OutlineNode, OutlineSource } from '../model/outline';
import { setSummary } from '../model/summaries';
import { reductionToCodes, type AnalysisField } from '../model/mayring';
import { update, updateSetting, useStore, select, toast, pushRecentCode, setPending, toggleCollapsed, setRetrieval, openRetrieval, revertLast, setCoderFilter } from './store';
import { choiceDialog, confirmDialog, promptDialog } from '../components/common/modal';
import { pickCode, ROOT_CHOICE } from '../components/common/CodePicker';
import { frequencies } from './derived';
import { t, tn } from '../i18n';
import { readableRange } from '../model/timecodes';
import { isDone, setDone } from '../model/progress';
import { applyVariableImport, renameVariable, type VariableImportPlan } from '../model/variables';

const state = () => useStore.getState();
const project = () => state().project!;

/* ------------------------------------------------------------------ */
/* Codes                                                               */
/* ------------------------------------------------------------------ */

/** Codes, die gerade per Schnelleingabe angelegt wurden und noch benannt werden. */
export const freshCodes = new Set<ID>();
const freshKey = (id: ID) => `fresh:${id}`;

export function createCode(opts: { parentId?: ID | null; index?: number; name?: string; edit?: boolean } = {}): ID | null {
  let id: ID | null = null;
  const parentId = opts.parentId ?? null;
  const edit = opts.edit !== false;
  const code = ops.newCode(project(), { name: opts.name ?? 'Neuer Code', parentId });
  update(
    t("Code „{0}“ erstellt", [code.name]),
    (p) => {
      code.createdBy = ensureCoder(p, getCoderIdentity()).id;
      tree.placeCode(p.codes, code, code.parentId, opts.index);
      id = code.id;
    },
    edit ? { coalesceKey: freshKey(code.id) } : {},
  );
  if (!id) return null;
  if (edit) freshCodes.add(id);
  if (parentId) toggleCollapsed(parentId, false);
  // Ein Filter im Codebaum würde den neuen Code verstecken – samt Eingabefeld für seinen Namen
  if (!tree.matchesCodeFilter(code, state().codeFilter)) useStore.setState({ codeFilter: '' });
  select({ kind: 'code', id });
  if (edit) useStore.setState({ editingCodeId: id });
  return id;
}

/** Wendet eine Änderung an einem frisch angelegten Code als Teil seines Erstellungsschritts an. */
function freshUpdate(id: ID, label: string, recipe: Parameters<typeof update>[1]) {
  if (freshCodes.has(id)) update(label, recipe, { coalesceKey: freshKey(id), coalesceAlways: true });
  else update(label, recipe);
}

/** Beendet die Bearbeitung eines Codes (Schnelleingabe). Leere neue Codes werden verworfen. */
export function finishEditing(id: ID, name: string | null): 'kept' | 'discarded' {
  const isFresh = freshCodes.has(id);
  freshCodes.delete(id);
  useStore.setState({ editingCodeId: null });
  const n = name?.trim() ?? '';
  if (isFresh && (name === null || !n)) {
    if (!revertLast(freshKey(id))) update(t("Leeren Code entfernt"), (p) => void ops.deleteCode(p, id));
    return 'discarded';
  }
  if (n && project().codes[id] && project().codes[id].name !== n) {
    if (isFresh) {
      freshCodes.add(id);
      freshUpdate(id, t("Code „{0}“ erstellt", [n]), (p) => {
        p.codes[id].name = n;
      });
      freshCodes.delete(id);
    } else renameCode(id, n);
  }
  return 'kept';
}

/** Während der Schnelleingabe: Name übernehmen und einrücken/ausrücken. */
export function editIndent(id: ID, name: string, direction: 'in' | 'out') {
  const n = name.trim();
  const label = freshCodes.has(id)
    ? t("Code „{0}“ erstellt", [n || project().codes[id]?.name])
    : direction === 'in'
      ? t("Code eingerückt")
      : t("Code ausgerückt");
  const isFresh = freshCodes.has(id);
  freshUpdate(id, label, (p) => {
    if (n) p.codes[id].name = n;
    let moved = false;
    if (direction === 'in') {
      const parent = tree.indent(p.codes, id);
      if (parent) parentToExpand = parent;
      moved = !!parent;
    } else moved = tree.outdent(p.codes, id);
    // Frisch angelegte Codes übernehmen die Farbe ihres neuen Elternknotens
    if (moved && isFresh) {
      const c = p.codes[id];
      c.color = c.parentId
        ? p.codes[c.parentId].color
        : nextRootColor(tree.getChildren(p.codes, null).filter((x) => x.id !== id).map((x) => x.color));
    }
  });
  if (parentToExpand) toggleCollapsed(parentToExpand, false);
  parentToExpand = null;
}
let parentToExpand: ID | null = null;

/** Neuer Code direkt unterhalb von `id` auf gleicher Ebene. */
export function createSiblingAfter(id: ID, name?: string, edit = true): ID | null {
  const c = project().codes[id];
  if (!c) return createCode({ name, edit });
  const idx = tree.siblingIndex(project().codes, id);
  return createCode({ parentId: c.parentId, index: idx + 1, name, edit });
}

export function createChild(id: ID, name?: string, edit = true): ID | null {
  return createCode({ parentId: id, name, edit });
}

export function renameCode(id: ID, name: string) {
  const n = name.trim();
  const c = project().codes[id];
  if (!c || !n || c.name === n) return;
  update(t("Code umbenannt in „{0}“", [n]), (p) => {
    p.codes[id].name = n;
    p.codes[id].updatedAt = nowIso();
  });
}

type CodeTextField = 'description' | 'anchorExamples' | 'codingRules' | 'memo';
const FIELD_LABEL: Record<CodeTextField, string> = {
  description: t("Definition"),
  anchorExamples: t("Ankerbeispiele"),
  codingRules: t("Kodierregeln"),
  memo: t("Code-Memo"),
};

export function setCodeField(id: ID, field: CodeTextField, value: string) {
  update(
    t("{0} bearbeitet", [FIELD_LABEL[field]]),
    (p) => {
      const c = p.codes[id];
      if (!c || c[field] === value) return;
      c[field] = value;
      c.updatedAt = nowIso();
    },
    { coalesceKey: `code:${id}:${field}` },
  );
}

export function setCodeColor(id: ID, color: string, includeDescendants = false) {
  update(t("Farbe geändert"), (p) => ops.setCodeColor(p, id, color, includeDescendants));
}

export function moveCodeTo(id: ID, parentId: ID | null, index?: number) {
  const name = project().codes[id]?.name;
  let ok = false;
  update(t("„{0}“ verschoben", [name]), (p) => {
    ok = tree.moveCode(p.codes, id, parentId, index);
  });
  if (!ok && parentId) toast(t("Ein Code kann nicht in seine eigenen Subcodes verschoben werden."), 'error');
  if (ok && parentId) toggleCollapsed(parentId, false);
}

export function indentCode(id: ID) {
  let parent: ID | null = null;
  update(t("Code eingerückt"), (p) => {
    parent = tree.indent(p.codes, id);
  });
  if (parent) toggleCollapsed(parent, false);
}

export function outdentCode(id: ID) {
  update(t("Code ausgerückt"), (p) => {
    tree.outdent(p.codes, id);
  });
}

export function moveCodeUp(id: ID) {
  update(t("Code nach oben verschoben"), (p) => {
    tree.moveUp(p.codes, id);
  });
}

export function moveCodeDown(id: ID) {
  update(t("Code nach unten verschoben"), (p) => {
    tree.moveDown(p.codes, id);
  });
}

export function duplicateCode(id: ID) {
  let newId: ID | null = null;
  update(t("Code dupliziert"), (p) => {
    newId = ops.duplicateCode(p, id, true);
  });
  if (newId) select({ kind: 'code', id: newId });
}

export function sortChildren(parentId: ID | null, recursive: boolean) {
  update(t("Codes alphabetisch sortiert"), (p) => tree.sortChildrenAlphabetically(p.codes, parentId, recursive));
}

export async function deleteCodeInteractive(id: ID) {
  const p = project();
  const code = p.codes[id];
  if (!code) return;
  const idx = tree.buildIndex(p.codes);
  const desc = tree.getDescendantIds(p.codes, id, idx);
  const freq = frequencies(p).get(id);
  const own = freq?.own ?? 0;
  const total = freq?.total ?? 0;

  let mode: 'all' | 'lift' | null = 'all';
  if (desc.length > 0) {
    mode = await choiceDialog<'all' | 'lift'>(
      t("„{0}“ löschen", [code.name]),
      total
        ? t('Der Code hat {0} und insgesamt {1}.', [tn('{0} Subcode', '{0} Subcodes', desc.length), tn('{0} codiertes Segment', '{0} codierte Segmente', total)])
        : t('Der Code hat {0}.', [tn('{0} Subcode', '{0} Subcodes', desc.length)]),
      [
        {
          value: 'lift',
          label: t("Nur diesen Code löschen"),
          description: own
            ? tn('Subcodes rücken eine Ebene nach oben. {0} Segment dieses Codes wird entfernt.', 'Subcodes rücken eine Ebene nach oben. {0} Segmente dieses Codes werden entfernt.', own)
            : t('Subcodes rücken eine Ebene nach oben.'),
        },
        {
          value: 'all',
          label: t("Code mit allen Subcodes löschen"),
          description: t("{0} und {1} werden entfernt.", [tn("{0} Code", "{0} Codes", desc.length + 1), tn("{0} Segment", "{0} Segmente", total)]),
          danger: true,
        },
      ],
    );
  } else if (own > 0) {
    const ok = await confirmDialog({
      title: t("„{0}“ löschen?", [code.name]),
      message: tn("Mit diesem Code ist {0} Segment codiert. Die Codierung wird ebenfalls entfernt.", "Mit diesem Code sind {0} Segmente codiert. Die Codierungen werden ebenfalls entfernt.", own),
      confirmLabel: t("Löschen"),
      danger: true,
    });
    if (!ok) mode = null;
  }
  if (!mode) return;
  update(t("Code „{0}“ gelöscht", [code.name]), (d) => {
    ops.deleteCode(d, id, mode === 'lift');
  });
  toast(t("„{0}“ gelöscht", [code.name]), 'info', { undo: true });
}

export async function mergeCodeInteractive(id: ID) {
  const code = project().codes[id];
  if (!code) return;
  const target = await pickCode({
    title: t("„{0}“ zusammenführen mit …", [code.name]),
    hint: t("Alle Segmente und Subcodes werden in den Zielcode übernommen; Definition und Memo werden angehängt. Der Code wird anschließend gelöscht."),
    excludeIds: [id],
    excludeDescendants: true,
    confirmLabel: t("Zusammenführen"),
  });
  if (!target || target === ROOT_CHOICE) return;
  const targetName = project().codes[target]?.name;
  let result = { ok: false, reason: '' } as ops.MergeResult;
  const done = update(t("„{0}“ mit „{1}“ zusammengeführt", [code.name, targetName]), (p) => {
    result = ops.mergeCodes(p, id, target);
  });
  if (!result.ok) {
    if (result.reason) toast(result.reason, 'error');
  } else if (done) {
    select({ kind: 'code', id: target });
    toast(t("„{0}“ → „{1}“ ({2} Segmente)", [code.name, targetName, result.moved]), 'success', { undo: true });
  }
}

export async function moveCodeInteractive(id: ID) {
  const code = project().codes[id];
  if (!code) return;
  const target = await pickCode({
    title: t("„{0}“ verschieben nach …", [code.name]),
    hint: t("Wählen Sie den neuen übergeordneten Code."),
    excludeIds: [id],
    excludeDescendants: true,
    allowRoot: true,
    rootLabel: t("Oberste Ebene (Hauptkategorie)"),
    confirmLabel: t("Verschieben"),
  });
  if (!target) return;
  moveCodeTo(id, target === ROOT_CHOICE ? null : target);
}

export function importOutline(nodes: OutlineNode[], parentId: ID | null) {
  let result = { created: 0, firstId: null as ID | null };
  update(t("Codes aus Gliederung angelegt"), (p) => {
    result = ops.importOutline(p, nodes, parentId);
  });
  if (parentId) toggleCollapsed(parentId, false);
  toast(tn('{0} Code angelegt', '{0} Codes angelegt', result.created), 'success', { undo: true });
  return result;
}

export function showCodeSegments(id: ID) {
  openRetrieval({ codeIds: [id], includeSubcodes: true });
}

/** Liefert die Gliederung eines Teilbaums (für "Als Gliederung kopieren" / Export). */
export function subtreeOutline(id: ID | null): OutlineSource[] {
  const p = project();
  const kids = id === null ? tree.getChildren(p.codes, null) : [p.codes[id]].filter(Boolean);
  const walk = (c: Code): OutlineSource => ({
    name: c.name,
    description: c.description,
    children: tree.getChildren(p.codes, c.id).map(walk),
  });
  return kids.map(walk);
}

/* ------------------------------------------------------------------ */
/* Codieren                                                            */
/* ------------------------------------------------------------------ */

/** Wendet einen Code auf die aktuelle (oder angegebene) Textauswahl an. */
export function applyCode(codeId: ID, range?: { documentId: ID; start: number; end: number }): ID | null {
  const p = project();
  const sel = range ?? state().pending;
  if (!sel) return null;
  const doc = p.documents[sel.documentId];
  const code = p.codes[codeId];
  if (!doc || !code) return null;
  const [start, end] = trimRange(doc.text, sel.start, sel.end);
  if (end <= start) return null;
  let segId: ID | null = null;
  update(t("„{0}“ codiert", [code.name]), (d) => {
    const me = ensureCoder(d, getCoderIdentity()).id;
    segId = addSegment(d.segments, doc.id, codeId, start, end, '', me);
  });
  pushRecentCode(codeId);
  if (!range) {
    setPending(null);
    window.getSelection()?.removeAllRanges();
  }
  if (segId) hintOwnCodingsHidden();
  return segId;
}

/**
 * Blendet der Filter „Codierende“ die eigenen Codierungen aus, verschwindet eine neue Codierung
 * sofort wieder – es sähe aus, als wäre nichts geschehen. Dann ein Hinweis mit „Mich einblenden“.
 */
function hintOwnCodingsHidden() {
  const filter = state().coderFilter;
  const me = getCoderIdentity().id;
  if (!filter || filter.includes(me)) return;
  toast(t("Codiert – Ihre Codierungen sind aber gerade ausgeblendet (Filter „Codierende“)."), 'info', {
    ms: 8000,
    action: { label: t("Mich einblenden"), run: () => setCoderFilter([...filter, me]) },
  });
}

/** Legt einen neuen Code an und codiert damit die aktuelle Auswahl. */
export function createCodeAndApply(name: string, parentId: ID | null): ID | null {
  const n = name.trim();
  if (!n) return null;
  const existing = tree.findSibling(project().codes, parentId, n);
  if (existing) {
    applyCode(existing.id);
    return existing.id;
  }
  const sel = state().pending;
  let id: ID | null = null;
  update(t("Code „{0}“ erstellt und codiert", [n]), (p) => {
    const c = ops.addCode(p, { name: n, parentId });
    p.codes[c.id].createdBy = ensureCoder(p, getCoderIdentity()).id;
    id = c.id;
    if (sel) {
      const doc = p.documents[sel.documentId];
      const [s, e] = trimRange(doc.text, sel.start, sel.end);
      if (e > s) addSegment(p.segments, doc.id, c.id, s, e, '', p.codes[c.id].createdBy);
    }
  });
  if (id) {
    pushRecentCode(id);
    if (parentId) toggleCollapsed(parentId, false);
  }
  setPending(null);
  window.getSelection()?.removeAllRanges();
  return id;
}

/** In-Vivo-Codierung: Der markierte Text wird zum Codenamen. */
export function inVivoCode(parentId: ID | null): ID | null {
  const sel = state().pending;
  if (!sel) return null;
  const doc = project().documents[sel.documentId];
  const [s, e] = trimRange(doc.text, sel.start, sel.end);
  const name = clipText(doc.text.slice(s, e).replace(/^[„"'»«‚]+|[“"'»«‘]+$/g, ''), 60);
  return createCodeAndApply(name, parentId);
}

export function removeSegment(id: ID) {
  const seg = project().segments[id];
  if (!seg) return;
  const code = project().codes[seg.codeId];
  update(t("Codierung „{0}“ entfernt", [code?.name ?? '']), (p) => {
    delete p.segments[id];
  });
  toast(t("Codierung entfernt"), 'info', { undo: true });
}

export async function changeSegmentCode(id: ID) {
  const seg = project().segments[id];
  if (!seg) return;
  const target = await pickCode({ title: t("Code des Segments ändern"), excludeIds: [seg.codeId], confirmLabel: t("Ändern") });
  if (!target || target === ROOT_CHOICE) return;
  const newId = recodeSegmentTo(id, target);
  if (newId) select({ kind: 'segment', id: newId });
}

/** Ordnet ein Segment ohne Rückfrage einem anderen Code zu; Gewicht, Kommentar und Analysefelder bleiben erhalten. */
export function recodeSegmentTo(id: ID, codeId: ID): ID | null {
  const p0 = project();
  if (!p0.segments[id] || !p0.codes[codeId]) return null;
  let newId: ID | null = null;
  update(t("Segment umcodiert"), (p) => {
    newId = recodeSegment(p.segments, id, codeId);
  });
  pushRecentCode(codeId);
  return newId;
}

export function setSegmentComment(id: ID, comment: string) {
  update(
    t("Segment-Kommentar bearbeitet"),
    (p) => {
      if (p.segments[id]) p.segments[id].comment = comment;
    },
    { coalesceKey: `seg:${id}:comment` },
  );
}

/** Gewicht 0–100 setzen; `undefined` entfernt die Gewichtung. */
export function setSegmentWeight(id: ID, weight: number | undefined) {
  update(
    weight === undefined ? t("Gewichtung entfernt") : t("Gewicht {0} gesetzt", [weight]),
    (p) => {
      const seg = p.segments[id];
      if (!seg) return;
      if (weight === undefined) delete seg.weight;
      else seg.weight = Math.max(0, Math.min(100, Math.round(weight)));
    },
    { coalesceKey: `seg:${id}:weight` },
  );
}

/** Fallzusammenfassung (Themenmatrix) bearbeiten; `codeId: null` = Fall insgesamt. */
export function setCaseSummary(documentId: ID, codeId: ID | null, text: string) {
  update(t("Fallzusammenfassung bearbeitet"), (p) => setSummary(p, documentId, codeId, text), {
    coalesceKey: `summary:${documentId}|${codeId ?? '*'}`,
  });
}

export function setSegmentRange(id: ID, start: number, end: number) {
  let kept = id;
  update(t("Segmentgrenzen angepasst"), (p) => {
    const s = p.segments[id];
    if (!s) return;
    const doc = p.documents[s.documentId];
    const [a, b] = trimRange(doc.text, start, end);
    if (b > a) {
      s.start = a;
      s.end = b;
      // reicht die Codierung jetzt an eine gleiche heran, werden beide eine (wie beim Codieren)
      kept = absorbNeighbours(p.segments, id);
    }
  });
  if (kept !== id) select({ kind: 'segment', id: kept });
}

export function segmentReference(id: ID): string {
  const p = project();
  const s = p.segments[id];
  const doc = s && p.documents[s.documentId];
  if (!s || !doc) return '';
  return `${doc.name}, ${paragraphLabel(splitParagraphs(doc.text), s.start, s.end)}`;
}

/** Übernimmt den Segmenttext als Ankerbeispiel in den Code. */
export function addAnchorExample(segmentId: ID) {
  const p = project();
  const s = p.segments[segmentId];
  if (!s) return;
  const doc = p.documents[s.documentId];
  const quote = `„${readableRange(doc.text, s.start, s.end, 'strip').replace(/\s+/g, ' ').trim()}“ (${segmentReference(segmentId)})`;
  update(t("Ankerbeispiel übernommen"), (d) => {
    const c = d.codes[s.codeId];
    c.anchorExamples = c.anchorExamples.trim() ? `${c.anchorExamples.trim()}\n\n${quote}` : quote;
    c.updatedAt = nowIso();
  });
  toast(t("Als Ankerbeispiel für „{0}“ übernommen", [p.codes[s.codeId].name]), 'success', { undo: true });
}

/** Codiert viele Bereiche auf einmal (z. B. Suchtreffer). */
export function applyCodeToRanges(codeId: ID, ranges: { documentId: ID; start: number; end: number }[]): number {
  let n = 0;
  const code = project().codes[codeId];
  update(t("{0} Stellen mit „{1}“ codiert", [ranges.length, code?.name]), (p) => {
    const me = ensureCoder(p, getCoderIdentity()).id;
    const add = segmentAdder(p.segments);
    for (const r of ranges) {
      const doc = p.documents[r.documentId];
      if (!doc) continue;
      const [s, e] = trimRange(doc.text, r.start, r.end);
      if (e > s && add(doc.id, codeId, s, e, '', me)) n++;
    }
  });
  pushRecentCode(codeId);
  return n;
}

/* ------------------------------------------------------------------ */
/* Dokumente                                                           */
/* ------------------------------------------------------------------ */

export function addDocuments(docs: { name: string; text: string; media?: MediaRef; original?: OriginalRef }[], groupId: ID | null = null): ID[] {
  const ids: ID[] = [];
  update(docs.length === 1 ? t("Dokument „{0}“ importiert", [docs[0].name]) : t("{0} Dokumente importiert", [docs.length]), (p) => {
    for (const d of docs) {
      const doc = ops.addDocument(p, d.name, d.text, groupId);
      if (d.media) doc.media = d.media;
      if (d.original) doc.original = d.original;
      ids.push(doc.id);
    }
  });
  return ids;
}

/**
 * Text `text` nahe `at` wiederfinden (das Dokument kann sich seit dem Vorschlag geändert haben,
 * etwa durch eine Korrektur oder Anonymisierung, die der Abgleich übernommen hat).
 */
function relocate(docText: string, text: string, at: number): number | null {
  let best: number | null = null;
  for (let i = docText.indexOf(text); i >= 0; i = docText.indexOf(text, i + 1)) {
    if (best === null || Math.abs(i - at) < Math.abs(best - at)) best = i;
    if (i > at) break; // weitere Treffer liegen noch weiter weg
  }
  return best;
}

/**
 * Mehrere Stellen in einem Schritt codieren (z. B. geprüfte KI-Vorschläge). Mit `text` wird die
 * Stelle geprüft und bei Bedarf wiedergefunden; ist der Text nicht mehr da, entfällt sie
 * (gezählt in `stats.stale`).
 */
export function addSegmentsBulk(
  codeId: ID,
  items: { documentId: ID; start: number; end: number; comment: string; text?: string }[],
  label: string,
  stats?: { stale: number },
): number {
  let n = 0;
  update(label, (d) => {
    if (!d.codes[codeId]) return;
    const me = ensureCoder(d, getCoderIdentity()).id;
    const add = segmentAdder(d.segments);
    for (const it of items) {
      const doc = d.documents[it.documentId];
      if (!doc) continue;
      let { start: from, end: to } = it;
      if (it.text && doc.text.slice(from, to) !== it.text) {
        const at = relocate(doc.text, it.text, from);
        if (at === null) {
          if (stats) stats.stale++;
          continue;
        }
        [from, to] = [at, at + it.text.length];
      }
      const [start, end] = trimRange(doc.text, from, to);
      if (end > start && add(doc.id, codeId, start, end, it.comment, me)) n++;
    }
  });
  return n;
}

/** „Von mir fertig codiert“ ein- oder ausschalten */
export function toggleDocumentDone(id: ID): boolean {
  const doc = project().documents[id];
  if (!doc) return false;
  const me = getCoderIdentity();
  const now = !isDone(project(), id, me.id);
  update(now ? t("„{0}“ als fertig codiert markiert", [doc.name]) : t("„{0}“ wieder als offen markiert", [doc.name]), (p) => {
    setDone(p, id, ensureCoder(p, me).id, now);
  });
  return now;
}

export function setDocumentOriginal(id: ID, original: OriginalRef | undefined) {
  update(original ? t("Original-PDF verknüpft") : t("Original-PDF entfernt"), (p) => {
    const d = p.documents[id];
    if (!d) return;
    if (original) d.original = original;
    else delete d.original;
    d.updatedAt = nowIso();
  });
}

export function setDocumentMedia(id: ID, media: MediaRef | undefined) {
  update(media ? t("Mediendatei verknüpft") : t("Mediendatei entfernt"), (p) => {
    const d = p.documents[id];
    if (!d) return;
    if (media) d.media = media;
    else delete d.media;
    d.updatedAt = nowIso();
  });
}

export function renameDocument(id: ID, name: string) {
  const n = name.trim();
  if (!n) return;
  update(t("Dokument umbenannt"), (p) => {
    if (p.documents[id]) p.documents[id].name = n;
  });
}

export function setDocumentMemo(id: ID, memo: string) {
  update(
    t("Dokument-Memo bearbeitet"),
    (p) => {
      if (p.documents[id]) p.documents[id].memo = memo;
    },
    { coalesceKey: `doc:${id}:memo` },
  );
}

export function setDocumentVariable(id: ID, name: string, value: string) {
  update(
    t("Variable gesetzt"),
    (p) => {
      const d = p.documents[id];
      if (!d) return;
      d.variables = { ...d.variables, [name]: value };
    },
    { coalesceKey: `doc:${id}:var:${name}` },
  );
}

export function addVariable(name: string) {
  const n = name.trim();
  if (!n || project().variableNames.includes(n)) return;
  update(t("Variable „{0}“ angelegt", [n]), (p) => {
    p.variableNames.push(n);
  });
}

export function renameVariableTo(from: string, to: string): boolean {
  // Bedingungen der Segmentliste mitnehmen (vor dem Umbenennen merken – danach gälten sie als verwaist)
  const conditions = state().retrieval.variables;
  let ok = false;
  update(t("Variable „{0}“ umbenannt", [from]), (p) => {
    ok = renameVariable(p, from, to);
  });
  if (ok && conditions.some((v) => v.name === from)) setRetrieval({ variables: conditions.map((v) => (v.name === from ? { ...v, name: to.trim() } : v)) });
  return ok;
}

/** Viele Werte in einem Schritt setzen (Import, Einfügen aus der Tabellenkalkulation) */
export function setVariablesBulk(changes: { documentId: ID; name: string; value: string }[], label: string): number {
  let n = 0;
  update(label, (p) => {
    for (const c of changes) {
      const d = p.documents[c.documentId];
      if (!d || !p.variableNames.includes(c.name) || (d.variables[c.name] ?? '') === c.value) continue;
      d.variables = { ...d.variables, [c.name]: c.value };
      n++;
    }
  });
  return n;
}

export function importVariables(plan: VariableImportPlan) {
  update(t("Dokumentvariablen importiert"), (p) => applyVariableImport(p, plan));
}

/** Variable aus dem ganzen Projekt löschen – mit Rückfrage, wenn Dokumente schon Werte haben */
export async function removeVariableInteractive(name: string) {
  const used = Object.values(project().documents).filter((d) => (d.variables[name] ?? '').trim()).length;
  if (used) {
    const ok = await confirmDialog({
      title: t("Variable „{0}“ löschen?", [name]),
      message: tn("{0} Dokument hat einen Wert für diese Variable.", "{0} Dokumente haben einen Wert für diese Variable.", used),
      confirmLabel: t("Löschen"),
      danger: true,
    });
    if (!ok) return;
  }
  removeVariable(name);
  toast(t("Variable „{0}“ entfernt", [name]), 'info', { undo: true });
}

export function removeVariable(name: string) {
  update(t("Variable „{0}“ entfernt", [name]), (p) => {
    p.variableNames = p.variableNames.filter((v) => v !== name);
    for (const d of Object.values(p.documents)) {
      if (name in d.variables) {
        const { [name]: _removed, ...rest } = d.variables;
        void _removed;
        d.variables = rest;
      }
    }
  });
}

export function setDocumentText(id: ID, text: string) {
  const doc = project().documents[id];
  if (!doc) return;
  const clean = text.replace(/\r\n?/g, '\n');
  let removed = 0;
  update(t("Dokumenttext bearbeitet"), (p) => {
    removed = adjustSegmentsForEdit(p.segments, id, doc.text, clean);
    p.documents[id].text = clean;
    p.documents[id].updatedAt = nowIso();
  });
  toast(removed ? tn("Text gespeichert – {0} Segment entfiel", "Text gespeichert – {0} Segmente entfielen", removed) : t("Text gespeichert"), removed ? 'info' : 'success', {
    undo: true,
  });
}

export async function deleteDocumentInteractive(id: ID) {
  const p = project();
  const doc = p.documents[id];
  if (!doc) return;
  const n = Object.values(p.segments).filter((s) => s.documentId === id).length;
  const base = n ? t("Das Dokument enthält {0} codierte Segmente, die ebenfalls gelöscht werden.", [n]) : t("Das Dokument wird aus dem Projekt entfernt.");
  const files = doc.media || doc.original;
  const ok = await confirmDialog({
    title: t("„{0}“ löschen?", [doc.name]),
    message: files
      ? `${base} ${t("Die verknüpfte Aufnahme bzw. das Original-PDF wird beim Schließen des Projekts aus diesem Browser gelöscht; bis dahin lässt sich das Löschen rückgängig machen.")}`
      : base,
    confirmLabel: t("Löschen"),
    danger: true,
  });
  if (!ok) return;
  update(t("Dokument „{0}“ gelöscht", [doc.name]), (d) => ops.deleteDocument(d, id));
  toast(t("„{0}“ gelöscht", [doc.name]), 'info', { undo: true });
}

export function moveDocument(id: ID, groupId: ID | null, index?: number) {
  update(t("Dokument verschoben"), (p) => ops.moveDocument(p, id, groupId, index));
}

export function addGroup(name: string): ID | null {
  let id: ID | null = null;
  update(t("Dokumentgruppe „{0}“ angelegt", [name]), (p) => {
    id = ops.addDocumentGroup(p, name).id;
  });
  return id;
}

export function renameGroup(id: ID, name: string) {
  const n = name.trim();
  if (!n) return;
  update(t("Dokumentgruppe umbenannt"), (p) => {
    if (p.documentGroups[id]) p.documentGroups[id].name = n;
  });
}

export async function deleteGroupInteractive(id: ID) {
  const p = project();
  const g = p.documentGroups[id];
  if (!g) return;
  const docs = Object.values(p.documents).filter((d) => d.groupId === id);
  let withDocs = false;
  if (docs.length) {
    const choice = await choiceDialog<'keep' | 'all'>(t("Gruppe „{0}“ löschen", [g.name]), tn("Die Gruppe enthält {0} Dokument.", "Die Gruppe enthält {0} Dokumente.", docs.length), [
      { value: 'keep', label: t("Nur Gruppe löschen"), description: t("Die Dokumente bleiben ungruppiert erhalten.") },
      { value: 'all', label: t("Gruppe mit allen Dokumenten löschen"), description: t("Inklusive aller Codierungen."), danger: true },
    ]);
    if (!choice) return;
    withDocs = choice === 'all';
  }
  update(t("Dokumentgruppe „{0}“ gelöscht", [g.name]), (d) => ops.deleteDocumentGroup(d, id, withDocs));
  toast(t("Gruppe gelöscht"), 'info', { undo: true });
}

/* ------------------------------------------------------------------ */
/* Projekt                                                             */
/* ------------------------------------------------------------------ */

export function renameProject(name: string) {
  const n = name.trim();
  if (!n) return;
  update(t("Projekt umbenannt"), (p) => {
    p.name = n;
  });
}

export function setProjectMemo(memo: string) {
  update(
    t("Projektmemo bearbeitet"),
    (p) => {
      p.memo = memo;
    },
    { coalesceKey: 'project:memo' },
  );
}

/* ------------------------------------------------------------------ */
/* Codierende Personen                                                 */
/* ------------------------------------------------------------------ */

/** Setzt den eigenen Namen (für alle Projekte in diesem Browser) und aktualisiert ihn im Projekt. */
export function setMyName(name: string) {
  const me = setParticipantName(name);
  if (project()?.coders?.[me.id] && project().coders[me.id].name !== me.name)
    update(t("Name geändert"), (p) => {
      ensureCoder(p, me);
    });
}

/** Ordnet Codierungen einer Person (oder ohne Zuordnung) einer anderen Person zu. */
export function reassignCodings(fromCoder: ID, toCoder: ID) {
  const target = toCoder === UNASSIGNED ? undefined : toCoder;
  let n = 0;
  update(t("Codierungen neu zugeordnet"), (p) => {
    for (const s of Object.values(p.segments)) {
      if ((s.coderId ?? UNASSIGNED) !== fromCoder) continue;
      if (target) s.coderId = target;
      else delete s.coderId;
      n++;
    }
    normalizeSegments(p.segments);
  });
  toast(tn("{0} Codierung neu zugeordnet", "{0} Codierungen neu zugeordnet", n), 'success', { undo: true });
}

/**
 * Konsensbildung: Übernimmt ein Segment für eine andere Person. Deren
 * überlappende Codierungen desselben Codes werden dabei ersetzt (Grenzen angleichen).
 */
export function copySegmentToCoder(segmentId: ID, coderId: ID) {
  const s = project().segments[segmentId];
  if (!s) return;
  const target = coderId === UNASSIGNED ? undefined : coderId;
  update(t("Codierung für andere Person übernommen"), (p) => {
    const seg = makeSegment(s.documentId, s.codeId, s.start, s.end, '', target);
    // ersetzt werden nur die Grenzen: Kommentar, Gewicht und Analyse der Person bleiben erhalten
    const comments: string[] = [];
    for (const o of Object.values(p.segments)) {
      if (o.documentId === s.documentId && o.codeId === s.codeId && (o.coderId ?? '') === (target ?? '') && o.start < s.end && s.start < o.end) {
        if (o.comment.trim()) comments.push(o.comment.trim());
        seg.weight = maxWeight(seg.weight, o.weight);
        joinAnalysis(seg, o);
        delete p.segments[o.id];
      }
    }
    if (s.comment.trim() && !comments.includes(s.comment.trim())) comments.push(s.comment.trim());
    seg.comment = comments.join('\n\n');
    if (seg.weight === undefined) delete seg.weight;
    p.segments[seg.id] = seg;
  });
  toast(t("Codierung übernommen"), 'success', { undo: true });
}

/* ------------------------------------------------------------------ */
/* Mehrere Codes gemeinsam                                             */
/* ------------------------------------------------------------------ */

export function moveCodesTo(ids: ID[], parentId: ID | null, index?: number) {
  const list = tree.topLevelSelection(project().codes, ids);
  if (list.length === 1) return moveCodeTo(list[0], parentId, index);
  let ok = false;
  update(t("{0} Codes verschoben", [list.length]), (p) => {
    ok = tree.moveCodes(p.codes, list, parentId, index);
  });
  if (!ok) toast(t("Codes können nicht in einen der ausgewählten Codes verschoben werden."), 'error');
  else if (parentId) toggleCollapsed(parentId, false);
}

export async function moveCodesInteractive(ids: ID[]) {
  const list = tree.topLevelSelection(project().codes, ids);
  const target = await pickCode({
    title: t("{0} Codes verschieben nach …", [list.length]),
    hint: t("Wählen Sie den neuen übergeordneten Code. Subcodes werden mitverschoben."),
    excludeIds: list,
    excludeDescendants: true,
    allowRoot: true,
    rootLabel: t("Oberste Ebene (Hauptkategorien)"),
    confirmLabel: t("Verschieben"),
  });
  if (!target) return;
  moveCodesTo(list, target === ROOT_CHOICE ? null : target);
}

export async function deleteCodesInteractive(ids: ID[]) {
  const p = project();
  const list = tree.topLevelSelection(p.codes, ids);
  if (list.length === 1) return deleteCodeInteractive(list[0]);
  const idx = tree.buildIndex(p.codes);
  const all = new Set(list.flatMap((id) => [id, ...tree.getDescendantIds(p.codes, id, idx)]));
  const segs = Object.values(p.segments).filter((s) => all.has(s.codeId)).length;
  const ok = await confirmDialog({
    // Gesamtzahl einschließlich Subcodes – sonst klingt „2 Codes löschen?“ harmloser, als es ist
    title: t("{0} Codes löschen?", [all.size]),
    message: segs
      ? t('Gelöscht werden {0} (inklusive Subcodes) und {1}.', [tn('{0} Code', '{0} Codes', all.size), tn('{0} Codierung', '{0} Codierungen', segs)])
      : t('Gelöscht werden {0} Codes (inklusive Subcodes).', [all.size]),
    confirmLabel: t("Löschen"),
    danger: true,
  });
  if (!ok) return;
  update(t("{0} Codes gelöscht", [list.length]), (d) => {
    for (const id of list) ops.deleteCode(d, id, false);
  });
  toast(t("{0} Codes gelöscht", [all.size]), 'info', { undo: true });
}

export async function mergeCodesInteractive(ids: ID[]) {
  const codes = project().codes;
  const chosen = ids.filter((id) => codes[id]);
  if (chosen.length < 2) return chosen[0] ? mergeCodeInteractive(chosen[0]) : undefined;
  const target = await pickCode({
    title: t("{0} Codes zusammenführen in …", [chosen.length]),
    hint: t("Alle Codierungen und Subcodes der ausgewählten Codes wandern in den Zielcode; Definitionen und Memos werden angehängt. Der Zielcode kann einer der ausgewählten sein."),
    confirmLabel: t("Zusammenführen"),
  });
  if (!target || target === ROOT_CHOICE) return;
  const cur = project().codes;
  if (chosen.some((id) => id !== target && tree.isDescendant(cur, id, target))) {
    toast(t("Der Zielcode liegt unterhalb eines ausgewählten Codes. Wählen Sie einen Zielcode außerhalb der Auswahl oder einen der ausgewählten Codes."), 'error');
    return;
  }
  // tiefere Codes zuerst, damit ausdrücklich gewählte Subcodes ebenfalls zusammengeführt werden
  const sources = chosen.filter((id) => id !== target).sort((a, b) => tree.getDepth(cur, b) - tree.getDepth(cur, a));
  let moved = 0;
  update(t("{0} Codes in „{1}“ zusammengeführt", [sources.length, cur[target].name]), (p) => {
    for (const id of sources) {
      const r = ops.mergeCodes(p, id, target);
      if (r.ok) moved += r.moved;
    }
  });
  select({ kind: 'code', id: target });
  toast(t("{0} Codes in „{1}“ zusammengeführt ({2} Codierungen)", [sources.length, cur[target].name, moved]), 'success', { undo: true });
}

export function showCodesSegments(ids: ID[]) {
  openRetrieval({ codeIds: ids.filter((id) => project().codes[id]), includeSubcodes: true });
}

export function setCodesColor(ids: ID[], color: string, includeDescendants = false) {
  update(
    ids.length > 1 ? t("Farbe von {0} Codes geändert", [ids.length]) : t("Farbe geändert"),
    (p) => {
      for (const id of ids) if (p.codes[id]) ops.setCodeColor(p, id, color, includeDescendants);
    },
    { coalesceKey: `color:${ids.join(',')}` },
  );
}

export function subtreesOutline(ids: ID[]): OutlineSource[] {
  return tree.topLevelSelection(project().codes, ids).flatMap((id) => subtreeOutline(id));
}

/* ------------------------------------------------------------------ */
/* Zusammenfassende Inhaltsanalyse (Mayring)                           */
/* ------------------------------------------------------------------ */

export function setSegmentAnalysis(id: ID, field: AnalysisField, value: string) {
  update(
    field === 'paraphrase' ? t("Paraphrase bearbeitet") : field === 'generalization' ? t("Generalisierung bearbeitet") : t("Reduktion bearbeitet"),
    (p) => {
      const s = p.segments[id];
      if (!s) return;
      if (value.trim()) s[field] = value;
      else delete s[field];
    },
    { coalesceKey: `seg:${id}:${field}` },
  );
}

export function setAbstractionLevel(text: string) {
  update(
    t("Abstraktionsniveau bearbeitet"),
    (p) => {
      if (text.trim()) p.abstractionLevel = text;
      else delete p.abstractionLevel;
    },
    { coalesceKey: 'abstractionLevel' },
  );
}

export async function reductionToCodesInteractive(segmentIds: ID[]) {
  const target = await pickCode({
    title: t("Kategorien aus der Reduktion anlegen unter …"),
    hint: t("Je Reduktion entsteht ein Code (gleichnamige werden wiederverwendet); die zugehörigen Stellen werden damit codiert."),
    allowRoot: true,
    rootLabel: t("Oberste Ebene (Hauptkategorien)"),
    confirmLabel: t("Anlegen und codieren"),
  });
  if (!target) return;
  const parentId = target === ROOT_CHOICE ? null : target;
  let res = { created: 0, coded: 0 };
  update(t("Kategorien aus der Reduktion angelegt"), (p) => {
    res = reductionToCodes(p, segmentIds, parentId, ensureCoder(p, getCoderIdentity()).id);
  });
  if (parentId) toggleCollapsed(parentId, false);
  toast(t("{0} angelegt, {1} codiert", [tn("{0} Kategorie", "{0} Kategorien", res.created), tn("{0} Stelle", "{0} Stellen", res.coded)]), 'success', { undo: true });
}

/* ------------------------------------------------------------------ */
/* Projektlogbuch                                                      */
/* ------------------------------------------------------------------ */

export function addLogEntry(category: LogCategory = 'Methode', text = ''): ID {
  const id = uid();
  const now = nowIso();
  update(t("Logbuch-Eintrag angelegt"), (p) => {
    p.logbook ??= {};
    p.logbook[id] = { id, date: now.slice(0, 10), category, text, authorId: ensureCoder(p, getCoderIdentity()).id, createdAt: now, updatedAt: now };
  });
  return id;
}

export function updateLogEntry(id: ID, patch: Partial<Pick<LogEntry, 'date' | 'category' | 'text'>>) {
  update(
    t("Logbuch-Eintrag bearbeitet"),
    (p) => {
      const e = p.logbook?.[id];
      if (!e) return;
      Object.assign(e, patch);
      e.updatedAt = nowIso();
    },
    { coalesceKey: `log:${id}:${Object.keys(patch).join(',')}` },
  );
}

export function deleteLogEntry(id: ID) {
  update(t("Logbuch-Eintrag gelöscht"), (p) => {
    delete p.logbook?.[id];
  });
  toast(t("Eintrag gelöscht"), 'info', { undo: true });
}

/* ------------------------------------------------------------------ */
/* Kategoriensystem sperren                                            */
/* ------------------------------------------------------------------ */

function logSetting(p: Project, text: string) {
  const now = nowIso();
  const id = uid();
  p.logbook ??= {};
  p.logbook[id] = { id, date: now.slice(0, 10), category: 'Kategoriensystem', text, authorId: ensureCoder(p, getCoderIdentity()).id, createdAt: now, updatedAt: now };
}

export async function lockCodebookInteractive() {
  let me = getCoderIdentity();
  if (!me.name.trim()) {
    const name = await promptDialog({ title: t("Unter welchem Namen sperren Sie das Kategoriensystem?"), label: t("Ihr Name"), confirmLabel: t("Weiter") });
    if (!name?.trim()) return;
    setMyName(name.trim());
    me = getCoderIdentity();
  }
  const ok = await confirmDialog({
    title: t("Kategoriensystem sperren?"),
    message: t("Danach können nur Sie ({0}) Codes anlegen, umbenennen, verschieben, löschen oder Definitionen ändern. Alle anderen codieren weiter mit den vorhandenen Codes. Die Sperre wird mit dem Projekt geteilt und im Logbuch vermerkt.", [me.name]),
    confirmLabel: t("Sperren"),
  });
  if (!ok) return;
  updateSetting((p) => {
    p.codebookLock = { by: me.id, byName: me.name, since: nowIso() };
    logSetting(p, `Kategoriensystem gesperrt (${me.name}).`);
  });
  toast(t("Kategoriensystem gesperrt"), 'success');
}

export async function unlockCodebookInteractive() {
  const lock = project().codebookLock;
  if (!lock) return;
  const me = getCoderIdentity();
  if (lock.by !== me.id) {
    const ok = await confirmDialog({
      title: t("Sperre einer anderen Person aufheben?"),
      message: t("Das Kategoriensystem wurde von {0} gesperrt. Heben Sie die Sperre nur nach Absprache auf – der Vorgang wird im Logbuch vermerkt.", [lock.byName || t('einer anderen Person')]),
      confirmLabel: t("Trotzdem aufheben"),
      danger: true,
    });
    if (!ok) return;
  }
  updateSetting((p) => {
    delete p.codebookLock;
    logSetting(
      p,
      lock.by !== me.id
        ? t('Sperre des Kategoriensystems aufgehoben ({0}, gesetzt von {1}).', [me.name || t('ohne Namen'), lock.byName])
        : t('Sperre des Kategoriensystems aufgehoben ({0}).', [me.name || t('ohne Namen')]),
    );
  });
  toast(t("Sperre aufgehoben"), 'info');
}
