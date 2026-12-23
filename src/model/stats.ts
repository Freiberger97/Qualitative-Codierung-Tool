import type { ID, Project, Segment } from './types';
import { buildIndex, getDescendantIds, type TreeIndex } from './codeTree';
import { overlaps, splitParagraphs, paragraphAt } from './segments';

export interface CodeFrequency {
  /** Segmente direkt mit diesem Code */
  own: number;
  /** inkl. aller Subcodes */
  total: number;
  /** Anzahl Dokumente mit diesem Code */
  docs: number;
  /** Anzahl Dokumente inkl. Subcodes */
  docsTotal: number;
}

export function segmentsByCode(segments: Record<ID, Segment>): Map<ID, Segment[]> {
  const m = new Map<ID, Segment[]>();
  for (const s of Object.values(segments)) {
    let arr = m.get(s.codeId);
    if (!arr) m.set(s.codeId, (arr = []));
    arr.push(s);
  }
  return m;
}

export function segmentsByDocument(segments: Record<ID, Segment>): Map<ID, Segment[]> {
  const m = new Map<ID, Segment[]>();
  for (const s of Object.values(segments)) {
    let arr = m.get(s.documentId);
    if (!arr) m.set(s.documentId, (arr = []));
    arr.push(s);
  }
  for (const arr of m.values()) arr.sort((a, b) => a.start - b.start || a.end - b.end);
  return m;
}

export function codeFrequencies(project: Project, index?: TreeIndex): Map<ID, CodeFrequency> {
  const idx = index ?? buildIndex(project.codes);
  const byCode = segmentsByCode(project.segments);
  const result = new Map<ID, CodeFrequency>();
  const visit = (id: ID): { total: number; docs: Set<ID> } => {
    const own = byCode.get(id) ?? [];
    const ownDocs = new Set(own.map((s) => s.documentId));
    let total = own.length;
    const docs = new Set(ownDocs);
    for (const child of idx.children.get(id) ?? []) {
      const r = visit(child.id);
      total += r.total;
      r.docs.forEach((d) => docs.add(d));
    }
    result.set(id, { own: own.length, total, docs: ownDocs.size, docsTotal: docs.size });
    return { total, docs };
  };
  for (const root of idx.roots) visit(root.id);
  return result;
}

/** Liefert pro ausgewähltem Code die Menge der Codes, die mitzählen (ggf. inkl. Subcodes). */
export function codeScopes(project: Project, codeIds: ID[], includeSubcodes: boolean): Map<ID, Set<ID>> {
  const idx = buildIndex(project.codes);
  const m = new Map<ID, Set<ID>>();
  for (const id of codeIds) {
    const set = new Set<ID>([id]);
    if (includeSubcodes) getDescendantIds(project.codes, id, idx).forEach((d) => set.add(d));
    m.set(id, set);
  }
  return m;
}

/** Code-Matrix: Häufigkeit codierter Segmente je Code (Zeile) und Dokument (Spalte). */
export function codeDocumentMatrix(
  project: Project,
  codeIds: ID[],
  docIds: ID[],
  includeSubcodes: boolean,
): number[][] {
  const scopes = codeScopes(project, codeIds, includeSubcodes);
  const docIndex = new Map(docIds.map((d, i) => [d, i]));
  const rows = codeIds.map(() => docIds.map(() => 0));
  const owners = new Map<ID, number[]>();
  codeIds.forEach((cid, ri) => {
    for (const c of scopes.get(cid)!) {
      let arr = owners.get(c);
      if (!arr) owners.set(c, (arr = []));
      arr.push(ri);
    }
  });
  for (const s of Object.values(project.segments)) {
    const ci = docIndex.get(s.documentId);
    if (ci === undefined) continue;
    for (const ri of owners.get(s.codeId) ?? []) rows[ri][ci] += 1;
  }
  return rows;
}

export type CooccurrenceMode = 'overlap' | 'paragraph';

/**
 * Code-Überschneidungen: Anzahl der Segmentpaare zweier Codes, die sich im selben
 * Dokument überlappen ('overlap') oder im selben Absatz vorkommen ('paragraph').
 * Diagonale = Anzahl Segmente des Codes.
 */
export function cooccurrenceMatrix(
  project: Project,
  codeIds: ID[],
  docIds: ID[],
  includeSubcodes: boolean,
  mode: CooccurrenceMode = 'overlap',
): number[][] {
  const scopes = codeScopes(project, codeIds, includeSubcodes);
  const owners = new Map<ID, number[]>();
  codeIds.forEach((cid, ri) => {
    for (const c of scopes.get(cid)!) {
      let arr = owners.get(c);
      if (!arr) owners.set(c, (arr = []));
      arr.push(ri);
    }
  });
  const n = codeIds.length;
  const m = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const docSet = new Set(docIds);
  const byDoc = segmentsByDocument(project.segments);
  for (const [docId, segs] of byDoc) {
    if (!docSet.has(docId)) continue;
    const doc = project.documents[docId];
    if (!doc) continue;
    const relevant = segs.filter((s) => owners.has(s.codeId));
    const paras = mode === 'paragraph' ? splitParagraphs(doc.text) : [];
    const range = (s: Segment) =>
      mode === 'paragraph' ? { start: paragraphAt(paras, s.start), end: paragraphAt(paras, Math.max(s.start, s.end - 1)) + 1 } : s;
    for (const s of relevant) for (const ri of owners.get(s.codeId)!) m[ri][ri] += 1;
    for (let i = 0; i < relevant.length; i++) {
      const a = relevant[i];
      const ra = range(a);
      for (let j = i + 1; j < relevant.length; j++) {
        const b = relevant[j];
        const rb = range(b);
        if (mode === 'overlap' && b.start >= a.end) break; // sortiert nach Start
        if (!overlaps(ra, rb)) continue;
        // Ein Segmentpaar zählt je Feld einmal – auch wenn Oberkategorien beide Codes enthalten
        // (sonst ergäbe Ober × Unter für zwei Segmente „Unter“ zwei statt einem Paar)
        const cells = new Set<number>();
        for (const x of owners.get(a.codeId)!) for (const y of owners.get(b.codeId)!) if (x !== y) cells.add(Math.min(x, y) * n + Math.max(x, y));
        for (const cell of cells) {
          const x = Math.floor(cell / n);
          const y = cell % n;
          m[x][y] += 1;
          m[y][x] += 1;
        }
      }
    }
  }
  return m;
}

export function wordCount(text: string): number {
  const m = text.match(/[\p{L}\p{N}\p{M}]+(?:[-'’][\p{L}\p{N}\p{M}]+)*/gu);
  return m ? m.length : 0;
}
