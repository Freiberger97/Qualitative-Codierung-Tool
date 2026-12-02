import type { DocProgress, ID, Project, QDocument, Segment } from './types';
import { nowIso } from './ids';
import { paragraphAt, splitParagraphs, type Paragraph } from './segments';
import { documentSpeakers, isInterviewer } from './speakers';
import { findTimeMarks } from './timecodes';

/**
 * Codierfortschritt: Wie viel eines Dokuments ist codiert, wo geht es weiter,
 * und wer hat es als fertig markiert?
 */

export const progressKey = (documentId: ID, coderId: ID) => `${documentId}|${coderId}`;

export function isDone(project: Project, documentId: ID, coderId: ID): boolean {
  return !!project.progress?.[progressKey(documentId, coderId)];
}

/** Personen, die ein Dokument als fertig markiert haben */
export function doneBy(project: Project, documentId: ID): ID[] {
  return Object.values(project.progress ?? {})
    .filter((p) => p.documentId === documentId)
    .map((p) => p.coderId);
}

/** Markiert (oder entfernt die Markierung) – für Immer-Drafts. */
export function setDone(project: Project, documentId: ID, coderId: ID, done: boolean): void {
  project.progress ??= {};
  const id = progressKey(documentId, coderId);
  if (!done) delete project.progress[id];
  else if (!project.progress[id]) project.progress[id] = { id, documentId, coderId, done: true, updatedAt: nowIso() } satisfies DocProgress;
}

/** Einträge zu gelöschten Dokumenten entfernen */
export function pruneProgress(project: Project): void {
  for (const p of Object.values(project.progress ?? {})) if (!project.documents[p.documentId]) delete project.progress![p.id];
}

/** Absätze, die zum zu codierenden Material zählen: nicht leer, keine reine Zeitmarke, kein Interviewer-Beitrag */
export function codableParagraphs(project: Project, doc: QDocument): Paragraph[] {
  const speakers = documentSpeakers(doc);
  const marks = findTimeMarks(doc.text);
  let m = 0;
  return splitParagraphs(doc.text).filter((p) => {
    if (p.end <= p.start) return false;
    const sp = speakers[p.index]?.speaker;
    if (sp && isInterviewer(project, sp)) return false;
    // Zeichen außerhalb von Zeitmarken und Leerraum?
    while (m < marks.length && marks[m].end <= p.start) m++;
    let pos = p.start;
    for (let k = m; k < marks.length && marks[k].start < p.end; k++) {
      if (/\S/.test(doc.text.slice(pos, marks[k].start))) return true;
      pos = marks[k].end;
    }
    return /\S/.test(doc.text.slice(pos, p.end));
  });
}

/** Absätze von `first` bis `last` als codierbarer Bereich (ohne Sprecherkennung, Zeitmarken und Leerraum an den Rändern) */
export function codableSpan(doc: QDocument, first: Paragraph, last: Paragraph): [number, number] {
  return [codableRange(doc, first)[0], codableRange(doc, last)[1]];
}

/** Markierung auf die berührten Absätze erweitern – wie beim Klick auf die Absatznummer ohne Sprecherkennung und Zeitmarken */
export function expandToCodableParagraphs(doc: QDocument, start: number, end: number): [number, number] {
  const paras = splitParagraphs(doc.text);
  if (!paras.length) return [start, end];
  const a = paras[paragraphAt(paras, start)];
  const b = paras[paragraphAt(paras, Math.max(start, end - 1))];
  return codableSpan(doc, a, b);
}

/** Bereich eines Absatzes ohne Sprecherkennung, Zeitmarken am Rand und Leerraum – das, was beim Codieren markiert wird */
export function codableRange(doc: QDocument, p: Paragraph): [number, number] {
  let start = Math.max(p.start, documentSpeakers(doc)[p.index]?.contentStart ?? p.start);
  let end = p.end;
  const marks = findTimeMarks(doc.text).filter((m) => m.start < p.end && m.end > p.start);
  const ws = /\s/;
  for (let changed = true; changed; ) {
    changed = false;
    while (start < end && ws.test(doc.text[start])) start++;
    while (end > start && ws.test(doc.text[end - 1])) end--;
    for (const m of marks) {
      if (m.start <= start && m.end > start) {
        start = Math.min(end, m.end);
        changed = true;
      }
      if (m.end >= end && m.start < end) {
        end = Math.max(start, m.start);
        changed = true;
      }
    }
  }
  return end > start ? [start, end] : [p.start, p.end];
}

const touches = (p: Paragraph, segs: readonly Segment[]) => segs.some((s) => s.start < p.end && s.end > p.start);

export interface Coverage {
  /** zu codierende Absätze (ohne Interviewer-Beiträge) */
  total: number;
  /** davon mit mindestens einer Codierung */
  coded: number;
  /** Anteil 0–100, gerundet */
  percent: number;
}

/** Anteil der zu codierenden Absätze, die mindestens eine Codierung tragen. `segs`: Segmente dieses Dokuments. */
export function coverage(project: Project, doc: QDocument, segs: readonly Segment[]): Coverage {
  const paras = codableParagraphs(project, doc);
  const coded = paras.filter((p) => touches(p, segs)).length;
  return { total: paras.length, coded, percent: paras.length ? Math.round((coded / paras.length) * 100) : 0 };
}

/**
 * Nächster zu codierender Absatz ohne Codierung nach der Textposition `from`
 * (am Dokumentende geht es vorn weiter). null: alles codiert.
 */
export function nextUncoded(project: Project, doc: QDocument, segs: readonly Segment[], from: number): { paragraph: Paragraph; wrapped: boolean } | null {
  const open = codableParagraphs(project, doc).filter((p) => !touches(p, segs));
  if (!open.length) return null;
  const next = open.find((p) => p.start >= from);
  return next ? { paragraph: next, wrapped: false } : { paragraph: open[0], wrapped: true };
}
