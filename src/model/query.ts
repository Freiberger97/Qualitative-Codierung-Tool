import type { ID, Project, QDocument, Segment } from './types';
import { buildIndex, getDescendantIds } from './codeTree';
import { paragraphAt, splitParagraphs } from './segments';
import { t as tr } from '../i18n';

/**
 * Kombinierte Abfragen über Codierungen (wie „komplexes Segment-Retrieval“
 * in MAXQDA bzw. das Query-Tool in ATLAS.ti).
 *
 * - any:       Segmente eines der gewählten Codes (ODER)
 * - overlap:   Segmente, die sich mit Segmenten ALLER anderen gewählten Codes überschneiden (UND)
 * - paragraph: … die mit allen anderen Codes in einem gemeinsamen Absatz liegen
 * - document:  … in Dokumenten, in denen alle anderen Codes ebenfalls vorkommen
 *
 * Ausgeschlossene Codes (NICHT) entfernen Segmente, die in derselben Beziehung
 * (bei „any“: Überschneidung) zu einem ausgeschlossenen Code stehen.
 */

export type QueryMode = 'any' | 'overlap' | 'paragraph' | 'document';

export type VarOp = '=' | '≠' | 'enthält' | '<' | '>';

export interface VarCondition {
  name: string;
  op: VarOp;
  value: string;
}

export interface CodeQuery {
  codeIds: ID[];
  includeSubcodes: boolean;
  mode: QueryMode;
  excludeCodeIds?: ID[];
  /** null = alle Dokumente */
  documentIds?: ID[] | null;
  variables?: VarCondition[];
}

export const MODE_LABELS: Record<QueryMode, string> = {
  any: tr("einer der Codes (ODER)"),
  overlap: tr("alle Codes überschneiden sich (UND)"),
  paragraph: tr("alle Codes im selben Absatz (UND)"),
  document: tr("alle Codes im selben Dokument (UND)"),
};

const toNumber = (s: string) => {
  const n = Number(s.trim().replace(',', '.'));
  return Number.isFinite(n) && s.trim() !== '' ? n : null;
};

export function matchesVariable(doc: QDocument, c: VarCondition): boolean {
  const v = (doc.variables?.[c.name] ?? '').trim();
  const w = c.value.trim();
  switch (c.op) {
    case '=':
      return v.toLowerCase() === w.toLowerCase();
    case '≠':
      return v.toLowerCase() !== w.toLowerCase();
    case 'enthält':
      return v.toLowerCase().includes(w.toLowerCase());
    case '<':
    case '>': {
      const a = toNumber(v);
      const b = toNumber(w);
      if (a === null || b === null) return false;
      return c.op === '<' ? a < b : a > b;
    }
  }
}

export function documentAllowed(doc: QDocument, q: Pick<CodeQuery, 'documentIds' | 'variables'>): boolean {
  if (q.documentIds && !q.documentIds.includes(doc.id)) return false;
  return (q.variables ?? []).filter((c) => c.name).every((c) => matchesVariable(doc, c));
}

const overlaps = (a: Segment, b: Segment) => a.start < b.end && b.start < a.end;

export function runCodeQuery(project: Project, q: CodeQuery): Segment[] {
  const idx = buildIndex(project.codes);
  const expand = (id: ID) => (q.includeSubcodes ? [id, ...getDescendantIds(project.codes, id, idx)] : [id]);
  const groups = q.codeIds.filter((id) => project.codes[id]).map((id) => new Set(expand(id)));
  if (!groups.length) return [];
  const excluded = new Set((q.excludeCodeIds ?? []).filter((id) => project.codes[id]).flatMap(expand));
  const relation: Exclude<QueryMode, 'any'> = q.mode === 'any' ? 'overlap' : q.mode;

  // Segmente je Dokument
  const byDoc = new Map<ID, Segment[]>();
  for (const s of Object.values(project.segments)) {
    const arr = byDoc.get(s.documentId) ?? [];
    arr.push(s);
    byDoc.set(s.documentId, arr);
  }

  const out: Segment[] = [];
  for (const [docId, segs] of byDoc) {
    const doc = project.documents[docId];
    if (!doc || !documentAllowed(doc, q)) continue;
    let paras: ReturnType<typeof splitParagraphs> | null = null;
    const paraRange = (s: Segment): [number, number] => {
      paras ??= splitParagraphs(doc.text);
      return [paragraphAt(paras, s.start), paragraphAt(paras, Math.max(s.start, s.end - 1))];
    };
    const related = (a: Segment, b: Segment, rel: typeof relation) => {
      if (rel === 'document') return true;
      if (rel === 'overlap') return overlaps(a, b);
      const [a1, a2] = paraRange(a);
      const [b1, b2] = paraRange(b);
      return a1 <= b2 && b1 <= a2;
    };
    const inGroup = groups.map((g) => segs.filter((s) => g.has(s.codeId)));
    const exSegs = excluded.size ? segs.filter((s) => excluded.has(s.codeId)) : [];
    const seen = new Set<ID>();
    groups.forEach((_, gi) => {
      for (const s of inGroup[gi]) {
        if (seen.has(s.id)) continue;
        if (q.mode !== 'any' && groups.length > 1) {
          // ein Segment erfüllt jede Gruppe, der es selbst angehört (z. B. „A inkl. Subcodes UND A1“ für ein A1-Segment)
          const ok = groups.every((g, hi) => hi === gi || g.has(s.codeId) || inGroup[hi].some((t) => t.id !== s.id && related(s, t, relation)));
          if (!ok) continue;
        }
        // NICHT: das Segment trägt selbst einen ausgeschlossenen Code oder steht in Beziehung zu einem solchen
        if (excluded.has(s.codeId) || exSegs.some((t) => t.id !== s.id && related(s, t, relation))) continue;
        seen.add(s.id);
        out.push(s);
      }
    });
  }
  return out;
}
