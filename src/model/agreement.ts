import type { ID, Project, Segment } from './types';
import { buildIndex, getAncestors, preorder } from './codeTree';
import { paragraphAt, splitParagraphs } from './segments';
import { segmentCoderKey } from './coders';
import { t } from '../i18n';

/**
 * Intercoder-Übereinstimmung zwischen zwei codierenden Personen.
 *
 * Drei Ebenen (vgl. Kuckartz/Rädiker 2022, MAXQDA):
 *  - Segmente: Ein Segment gilt als übereinstimmend, wenn die andere Person
 *    im selben Dokument ein Segment derselben Kategorie gesetzt hat, das sich
 *    mindestens zu `minOverlap` überschneidet (Schnittmenge / Vereinigung).
 *    Beide Richtungen werden gezählt. Zufallskorrektur nach Brennan & Prediger
 *    (1981) mit p_c = 1 / Anzahl der Kategorien.
 *  - Absätze: Für jeden (nicht leeren) Absatz und jede Kategorie: hat A / B
 *    die Kategorie im Absatz vergeben? → Vierfeldertafel, Cohens Kappa.
 *  - Dokumente: Kommt die Kategorie im Dokument vor? → Cohens Kappa.
 */

export type EvaluationLevel = 1 | 2 | 3 | 'all';

export interface AgreementOptions {
  coderA: ID;
  coderB: ID;
  /** 1–3: Kategorien dieser Ebene inkl. Subcodes; 'all': jeder Code einzeln */
  level: EvaluationLevel;
  /** null = alle Dokumente */
  documentIds?: ID[] | null;
  /** nur Dokumente auswerten, in denen beide Personen codiert haben */
  onlyDocsCodedByBoth: boolean;
  /** Mindestüberlappung für die Segmentebene (0–1) */
  minOverlap: number;
}

export interface Table2x2 {
  both: number;
  onlyA: number;
  onlyB: number;
  neither: number;
}

export interface Measured extends Table2x2 {
  percent: number | null;
  kappa: number | null;
}

export interface SegmentCounts {
  /** Segmente von A, die bei B eine Entsprechung haben */
  matchedA: number;
  totalA: number;
  matchedB: number;
  totalB: number;
  percent: number | null;
}

export interface RowAgreement {
  codeId: ID;
  depth: number;
  segments: SegmentCounts;
  paragraphs: Measured;
  documents: Measured;
}

export interface Disagreement {
  segmentId: ID;
  /** wer das Segment gesetzt hat */
  side: 'A' | 'B';
  rowCodeId: ID;
  documentId: ID;
  start: number;
  end: number;
  /** größte Überschneidung mit einem Segment der anderen Person in derselben Kategorie (0–1) */
  bestOverlap: number;
}

export interface AgreementResult {
  documentIds: ID[];
  rows: RowAgreement[];
  total: {
    segments: SegmentCounts & { kappa: number | null };
    paragraphs: Measured;
    documents: Measured;
  };
  disagreements: Disagreement[];
}

/* ------------------------------------------------------------------ */
/* Maße                                                                */
/* ------------------------------------------------------------------ */

export function cohenKappa(t: Table2x2): number | null {
  const n = t.both + t.onlyA + t.onlyB + t.neither;
  if (!n) return null;
  const po = (t.both + t.neither) / n;
  const aYes = (t.both + t.onlyA) / n;
  const bYes = (t.both + t.onlyB) / n;
  const pe = aYes * bYes + (1 - aYes) * (1 - bYes);
  if (1 - pe < 1e-12) return null; // nicht definiert (z. B. keine Person hat die Kategorie je vergeben)
  if (Math.abs(po - pe) < 1e-12) return 0; // Rundungsrest: genau zufällige Übereinstimmung, nicht „knapp negativ“
  return (po - pe) / (1 - pe);
}

export function percentAgreement(t: Table2x2): number | null {
  const n = t.both + t.onlyA + t.onlyB + t.neither;
  return n ? (t.both + t.neither) / n : null;
}

/** Kappa nach Brennan & Prediger (1981): p_c = 1 / k */
export function brennanPrediger(po: number | null, categories: number): number | null {
  if (po === null || categories < 2) return null;
  const pc = 1 / categories;
  return (po - pc) / (1 - pc);
}

/** Überschneidung zweier Bereiche relativ zu ihrer Vereinigung (0–1). */
export function overlapRatio(a: { start: number; end: number }, b: { start: number; end: number }): number {
  const inter = Math.min(a.end, b.end) - Math.max(a.start, b.start);
  if (inter <= 0) return 0;
  const union = Math.max(a.end, b.end) - Math.min(a.start, b.start);
  return union > 0 ? inter / union : 0;
}

/** Einordnung nach Landis & Koch (1977). */
export function kappaLabel(k: number | null): string {
  if (k === null) return t('nicht bestimmbar');
  if (k < 0) return t('schlecht');
  if (k <= 0.2) return t('gering');
  if (k <= 0.4) return t('ausreichend');
  if (k <= 0.6) return t('mittelmäßig');
  if (k <= 0.8) return t('beachtlich');
  return t('fast vollkommen');
}

function measured(t: Table2x2): Measured {
  return { ...t, percent: percentAgreement(t), kappa: cohenKappa(t) };
}

const empty = (): Table2x2 => ({ both: 0, onlyA: 0, onlyB: 0, neither: 0 });

function add(t: Table2x2, a: boolean, b: boolean) {
  if (a && b) t.both++;
  else if (a) t.onlyA++;
  else if (b) t.onlyB++;
  else t.neither++;
}

/* ------------------------------------------------------------------ */
/* Kategorien (Zeilen)                                                 */
/* ------------------------------------------------------------------ */

/**
 * Bestimmt die auszuwertenden Kategorien. Bei Ebene n wird jeder Code der
 * Kategorie auf Ebene n (bzw. sich selbst, wenn er höher liegt) zugeordnet –
 * jede Codierung zählt also genau einmal.
 */
export function evaluationRows(project: Project, level: EvaluationLevel): { rows: { codeId: ID; depth: number }[]; rowOf: Map<ID, ID> } {
  const idx = buildIndex(project.codes);
  const all = preorder(project.codes, idx);
  const rowOf = new Map<ID, ID>();
  if (level === 'all') {
    for (const r of all) rowOf.set(r.code.id, r.code.id);
    return { rows: all.map((r) => ({ codeId: r.code.id, depth: r.depth })), rowOf };
  }
  const maxDepth = level - 1;
  const rows: { codeId: ID; depth: number }[] = [];
  for (const r of all) {
    if (r.depth < maxDepth && r.hasChildren) continue; // wird durch tiefere Kategorien vertreten
    if (r.depth <= maxDepth) {
      rows.push({ codeId: r.code.id, depth: r.depth });
      rowOf.set(r.code.id, r.code.id);
    } else {
      const anc = getAncestors(project.codes, r.code.id)[maxDepth];
      if (anc) rowOf.set(r.code.id, anc.id);
    }
  }
  // Kategorien oberhalb der Ebene, die selbst codiert wurden, obwohl sie Subcodes haben
  const directlyUsed = new Set(Object.values(project.segments).map((s) => s.codeId));
  for (const r of all) {
    if (r.depth < maxDepth && r.hasChildren && !rowOf.has(r.code.id) && directlyUsed.has(r.code.id)) {
      rowOf.set(r.code.id, r.code.id);
      rows.push({ codeId: r.code.id, depth: r.depth });
    }
  }
  const order = new Map(all.map((r, i) => [r.code.id, i]));
  rows.sort((a, b) => order.get(a.codeId)! - order.get(b.codeId)!);
  return { rows, rowOf };
}

/* ------------------------------------------------------------------ */
/* Berechnung                                                          */
/* ------------------------------------------------------------------ */

export function computeAgreement(project: Project, opts: AgreementOptions): AgreementResult {
  const { rows, rowOf } = evaluationRows(project, opts.level);
  const rowIds = rows.map((r) => r.codeId);
  const isA = (s: Segment) => segmentCoderKey(s) === opts.coderA;
  const isB = (s: Segment) => segmentCoderKey(s) === opts.coderB;

  const allowed = opts.documentIds ? new Set(opts.documentIds) : null;
  const byDoc = new Map<ID, { a: Segment[]; b: Segment[] }>();
  for (const s of Object.values(project.segments)) {
    if (!project.documents[s.documentId] || (allowed && !allowed.has(s.documentId))) continue;
    const a = isA(s);
    const b = isB(s);
    if (!a && !b) continue;
    let e = byDoc.get(s.documentId);
    if (!e) byDoc.set(s.documentId, (e = { a: [], b: [] }));
    (a ? e.a : e.b).push(s);
  }
  const docOrder = Object.values(project.documents).sort((x, y) => x.order - y.order || x.name.localeCompare(y.name));
  const documentIds = docOrder
    .map((d) => d.id)
    .filter((id) => (!allowed || allowed.has(id)) && (!opts.onlyDocsCodedByBoth || (byDoc.get(id)?.a.length && byDoc.get(id)?.b.length)));

  const segRows = new Map<ID, SegmentCounts>(rowIds.map((id) => [id, { matchedA: 0, totalA: 0, matchedB: 0, totalB: 0, percent: null }]));
  const paraRows = new Map<ID, Table2x2>(rowIds.map((id) => [id, empty()]));
  const docRows = new Map<ID, Table2x2>(rowIds.map((id) => [id, empty()]));
  const disagreements: Disagreement[] = [];

  for (const docId of documentIds) {
    const doc = project.documents[docId];
    const segs = byDoc.get(docId) ?? { a: [], b: [] };
    const paras = splitParagraphs(doc.text).filter((p) => p.end > p.start);
    const allParas = splitParagraphs(doc.text);
    // Zeile → Segmente je Person
    const perRow = new Map<ID, { a: Segment[]; b: Segment[] }>();
    for (const side of ['a', 'b'] as const)
      for (const s of segs[side]) {
        const row = rowOf.get(s.codeId);
        if (!row) continue;
        let e = perRow.get(row);
        if (!e) perRow.set(row, (e = { a: [], b: [] }));
        e[side].push(s);
      }

    for (const row of rowIds) {
      const e = perRow.get(row) ?? { a: [], b: [] };
      // Segmentebene
      const sc = segRows.get(row)!;
      const check = (own: Segment[], other: Segment[], side: 'A' | 'B') => {
        for (const s of own) {
          let best = 0;
          for (const o of other) best = Math.max(best, overlapRatio(s, o));
          const ok = best >= opts.minOverlap - 1e-9 && best > 0;
          if (side === 'A') {
            sc.totalA++;
            if (ok) sc.matchedA++;
          } else {
            sc.totalB++;
            if (ok) sc.matchedB++;
          }
          if (!ok)
            disagreements.push({ segmentId: s.id, side, rowCodeId: row, documentId: docId, start: s.start, end: s.end, bestOverlap: best });
        }
      };
      check(e.a, e.b, 'A');
      check(e.b, e.a, 'B');

      // Absatzebene
      const coveredParas = (list: Segment[]) => {
        const set = new Set<number>();
        for (const s of list) {
          const from = paragraphAt(allParas, s.start);
          const to = paragraphAt(allParas, Math.max(s.start, s.end - 1));
          for (let i = from; i <= to; i++) set.add(i);
        }
        return set;
      };
      const pa = coveredParas(e.a);
      const pb = coveredParas(e.b);
      const pt = paraRows.get(row)!;
      for (const p of paras) add(pt, pa.has(p.index), pb.has(p.index));

      // Dokumentebene
      add(docRows.get(row)!, e.a.length > 0, e.b.length > 0);
    }
  }

  const resultRows: RowAgreement[] = rows.map((r) => {
    const sc = segRows.get(r.codeId)!;
    const units = sc.totalA + sc.totalB;
    return {
      codeId: r.codeId,
      depth: r.depth,
      segments: { ...sc, percent: units ? (sc.matchedA + sc.matchedB) / units : null },
      paragraphs: measured(paraRows.get(r.codeId)!),
      documents: measured(docRows.get(r.codeId)!),
    };
  });

  const sumSeg = resultRows.reduce(
    (t, r) => ({
      matchedA: t.matchedA + r.segments.matchedA,
      totalA: t.totalA + r.segments.totalA,
      matchedB: t.matchedB + r.segments.matchedB,
      totalB: t.totalB + r.segments.totalB,
    }),
    { matchedA: 0, totalA: 0, matchedB: 0, totalB: 0 },
  );
  const segUnits = sumSeg.totalA + sumSeg.totalB;
  const segPercent = segUnits ? (sumSeg.matchedA + sumSeg.matchedB) / segUnits : null;
  // Für die Zufallskorrektur zählen nur Kategorien, die in der Auswertung überhaupt vorkommen
  const usedCategories = resultRows.filter((r) => r.segments.totalA + r.segments.totalB > 0).length;
  const pool = (key: 'paragraphs' | 'documents'): Table2x2 =>
    resultRows.reduce(
      (t, r) => ({ both: t.both + r[key].both, onlyA: t.onlyA + r[key].onlyA, onlyB: t.onlyB + r[key].onlyB, neither: t.neither + r[key].neither }),
      empty(),
    );

  const docIdx = new Map(documentIds.map((d, i) => [d, i]));
  disagreements.sort((x, y) => docIdx.get(x.documentId)! - docIdx.get(y.documentId)! || x.start - y.start || (x.side < y.side ? -1 : 1));

  return {
    documentIds,
    rows: resultRows,
    total: {
      segments: { ...sumSeg, percent: segPercent, kappa: brennanPrediger(segPercent, usedCategories) },
      paragraphs: measured(pool('paragraphs')),
      documents: measured(pool('documents')),
    },
    disagreements,
  };
}

/** Personen (inkl. „ohne Zuordnung“), die im Projekt codiert haben, mit Anzahl Segmenten. */
export function codersWithCounts(project: Project): { id: ID; count: number }[] {
  const m = new Map<ID, number>();
  for (const s of Object.values(project.segments)) m.set(segmentCoderKey(s), (m.get(segmentCoderKey(s)) ?? 0) + 1);
  return Array.from(m.entries())
    .map(([id, count]) => ({ id, count }))
    .sort((a, b) => b.count - a.count);
}
