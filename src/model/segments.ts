import type { ID, Segment } from './types';
import { uid, nowIso } from './ids';
import { t } from '../i18n';
import { diffHunks, mapPosition } from './textDiff';

export interface Paragraph {
  index: number; // 0-basiert
  start: number;
  end: number; // exklusiv, ohne '\n'
}

/** Zuletzt zerlegte Texte (lange Dokumente werden sonst bei jeder Änderung mehrfach zerlegt). */
const paraCache = new Map<string, readonly Paragraph[]>();
const PARA_CACHE_SIZE = 8;

/** Zerlegt Text in Absätze (Zeilen). Jede Zeile ist ein Absatz. Das Ergebnis ist unveränderlich. */
export function splitParagraphs(text: string): Paragraph[] {
  const hit = paraCache.get(text);
  if (hit) return hit as Paragraph[];
  const out = computeParagraphs(text);
  if (paraCache.size >= PARA_CACHE_SIZE) paraCache.delete(paraCache.keys().next().value!);
  paraCache.set(text, out);
  return out;
}

function computeParagraphs(text: string): Paragraph[] {
  const out: Paragraph[] = [];
  let start = 0;
  let index = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i === text.length || text.charCodeAt(i) === 10) {
      let end = i;
      if (end > start && text.charCodeAt(end - 1) === 13) end -= 1; // \r\n
      out.push(Object.freeze({ index: index++, start, end }));
      start = i + 1;
    }
  }
  return Object.freeze(out) as Paragraph[];
}

/** Index des Absatzes, der `offset` enthält (binäre Suche). */
export function paragraphAt(paras: Paragraph[], offset: number): number {
  let lo = 0;
  let hi = paras.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (paras[mid].start <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Absatzangabe für Quellenverweise, z. B. "Abs. 4" oder "Abs. 4–7" (1-basiert). */
export function paragraphLabel(paras: Paragraph[], start: number, end: number): string {
  const a = paragraphAt(paras, start) + 1;
  const b = paragraphAt(paras, Math.max(start, end - 1)) + 1;
  return a === b ? t('Abs. {0}', [a]) : t('Abs. {0}–{1}', [a, b]);
}

export function paragraphSpan(paras: Paragraph[], start: number, end: number): [number, number] {
  return [paragraphAt(paras, start) + 1, paragraphAt(paras, Math.max(start, end - 1)) + 1];
}

const WS = /\s/;

/** Entfernt Leerraum an den Rändern einer Auswahl. */
export function trimRange(text: string, start: number, end: number): [number, number] {
  let s = Math.max(0, Math.min(start, end));
  let e = Math.min(text.length, Math.max(start, end));
  while (s < e && WS.test(text[s])) s++;
  while (e > s && WS.test(text[e - 1])) e--;
  return [s, e];
}

export function expandToParagraph(text: string, start: number, end: number): [number, number] {
  const paras = splitParagraphs(text);
  const a = paras[paragraphAt(paras, start)];
  const b = paras[paragraphAt(paras, Math.max(start, end - 1))];
  return trimRange(text, a.start, b.end);
}

const SENTENCE_END = /[.!?…]/;

export function expandToSentence(text: string, start: number, end: number): [number, number] {
  let s = start;
  while (s > 0) {
    const ch = text[s - 1];
    if (ch === '\n') break;
    if (SENTENCE_END.test(ch) && s < text.length && WS.test(text[s])) break;
    s--;
  }
  let e = Math.max(end, start);
  // Leerraum am Ende der Markierung zählt nicht; endet sie schon an einem Satzende, bleibt sie stehen
  while (e > start && WS.test(text[e - 1])) e--;
  const complete = e > start && SENTENCE_END.test(text[e - 1]) && (e >= text.length || WS.test(text[e]));
  while (!complete && e < text.length) {
    const ch = text[e];
    if (ch === '\n') break;
    e++;
    if (SENTENCE_END.test(ch) && (e >= text.length || WS.test(text[e]))) break;
  }
  return trimRange(text, s, e);
}

export function overlaps(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
  return a.start < b.end && b.start < a.end;
}

export function touchesOrOverlaps(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
  return a.start <= b.end && b.start <= a.end;
}

export function makeSegment(documentId: ID, codeId: ID, start: number, end: number, comment = '', coderId?: ID): Segment {
  const seg: Segment = { id: uid(), documentId, codeId, start, end, comment, createdAt: nowIso() };
  if (coderId) seg.coderId = coderId;
  return seg;
}

/**
 * Fügt ein codiertes Segment hinzu. Überlappt es mit einem bestehenden Segment
 * desselben Codes im selben Dokument UND derselben codierenden Person, werden
 * beide vereinigt (wie in MAXQDA). Codierungen verschiedener Personen bleiben
 * getrennt – sonst ließe sich die Intercoder-Übereinstimmung nicht bestimmen.
 * Mutiert `segments` (Immer-Draft-tauglich) und gibt die ID des Ergebnis-Segments zurück.
 */
export function addSegment(
  segments: Record<ID, Segment>,
  documentId: ID,
  codeId: ID,
  start: number,
  end: number,
  comment = '',
  coderId?: ID,
): ID | null {
  if (end <= start) return null;
  const same = Object.values(segments).filter(
    (s) =>
      s.documentId === documentId &&
      s.codeId === codeId &&
      (s.coderId ?? '') === (coderId ?? '') &&
      touchesOrOverlaps(s, { start, end }),
  );
  return mergeInto(segments, same, documentId, codeId, start, end, comment, coderId);
}

/**
 * Wie addSegment für viele Segmente auf einmal (Autocodieren, Sprecherbeiträge, KI-Vorschläge,
 * Importe): Die vorhandenen Segmente werden einmal je (Dokument, Code, Person) verzeichnet, statt
 * für jedes neue Segment alle zu durchsuchen – sonst O(Treffer × Segmente), bei Tausenden Treffern
 * mehrere Sekunden eingefrorene Oberfläche.
 */
export function segmentAdder(segments: Record<ID, Segment>) {
  const key = (documentId: ID, codeId: ID, coderId?: ID) => `${documentId}\u0000${codeId}\u0000${coderId ?? ''}`;
  const groups = new Map<string, Set<ID>>();
  const group = (k: string) => {
    let g = groups.get(k);
    if (!g) groups.set(k, (g = new Set()));
    return g;
  };
  for (const [id, s] of Object.entries(segments)) group(key(s.documentId, s.codeId, s.coderId)).add(id);
  return (documentId: ID, codeId: ID, start: number, end: number, comment = '', coderId?: ID): ID | null => {
    if (end <= start) return null;
    const g = group(key(documentId, codeId, coderId));
    const same: Segment[] = [];
    for (const id of g) {
      const s = segments[id];
      if (s && touchesOrOverlaps(s, { start, end })) same.push(s);
    }
    const id = mergeInto(segments, same, documentId, codeId, start, end, comment, coderId);
    for (const s of same) if (!segments[s.id]) g.delete(s.id);
    if (id) g.add(id);
    return id;
  };
}

/**
 * Nach dem Verschieben der Grenzen eines Segments: Codierungen desselben Codes und derselben
 * Person, die es jetzt berührt oder überlappt, werden mit ihm vereinigt (wie beim Codieren) –
 * sonst stünde dieselbe Stelle doppelt in Häufigkeiten und Segmentliste.
 */
export function absorbNeighbours(segments: Record<ID, Segment>, id: ID): ID {
  const s = segments[id];
  if (!s) return id;
  const others = Object.values(segments).filter(
    (o) => o.id !== id && o.documentId === s.documentId && o.codeId === s.codeId && (o.coderId ?? '') === (s.coderId ?? '') && touchesOrOverlaps(o, s),
  );
  if (!others.length) return id;
  return mergeInto(segments, others, s.documentId, s.codeId, s.start, s.end, s.comment, s.coderId, s) ?? id;
}

/** Neues Segment anlegen bzw. mit den berührten/überlappenden Segmenten `same` vereinigen */
function mergeInto(
  segments: Record<ID, Segment>,
  same: Segment[],
  documentId: ID,
  codeId: ID,
  start: number,
  end: number,
  comment: string,
  coderId: ID | undefined,
  /** vorhandenes Segment, das in die Vereinigung eingeht (Gewicht, Analyse; wird ggf. entfernt) */
  incoming?: Segment,
): ID | null {
  if (incoming) {
    same = [...same, incoming];
  }
  if (same.length === 0) {
    const seg = makeSegment(documentId, codeId, start, end, comment, coderId);
    segments[seg.id] = seg;
    return seg.id;
  }
  const keep = same.sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
  let s = start;
  let e = end;
  let weight: number | undefined;
  const comments: string[] = [];
  for (const seg of same) {
    s = Math.min(s, seg.start);
    e = Math.max(e, seg.end);
    weight = maxWeight(weight, seg.weight);
    if (seg.comment.trim()) comments.push(seg.comment.trim());
    if (seg.id !== keep.id) {
      joinAnalysis(segments[keep.id], seg);
      delete segments[seg.id];
    }
  }
  if (comment.trim()) comments.push(comment.trim());
  const k = segments[keep.id];
  k.start = s;
  k.end = e;
  k.comment = Array.from(new Set(comments)).join('\n\n');
  if (weight !== undefined) k.weight = weight;
  return keep.id;
}

const ANALYSIS_FIELDS = ['paraphrase', 'generalization', 'reduction'] as const;

/** Mayring-Felder zweier vereinigter Segmente zusammenführen (unterschiedliche Angaben bleiben beide erhalten). */
export function joinAnalysis(target: Segment, other: Segment) {
  for (const f of ANALYSIS_FIELDS) {
    const a = target[f]?.trim();
    const b = other[f]?.trim();
    if (b && a !== b) target[f] = a ? `${a} / ${b}` : b;
  }
}

/** Beim Vereinigen zweier Segmente bleibt das höhere Gewicht erhalten. */
export function maxWeight(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.max(a, b);
}

/** Vereinigt überlappende Segmente desselben Codes und derselben Person (z. B. nach dem Zusammenführen von Codes). */
export function normalizeSegments(segments: Record<ID, Segment>): void {
  const groups = new Map<string, Segment[]>();
  for (const s of Object.values(segments)) {
    const k = `${s.documentId}|${s.codeId}|${s.coderId ?? ''}`;
    let arr = groups.get(k);
    if (!arr) groups.set(k, (arr = []));
    arr.push(s);
  }
  for (const arr of groups.values()) {
    if (arr.length < 2) continue;
    arr.sort((a, b) => a.start - b.start || a.end - b.end);
    let cur = segments[arr[0].id];
    for (let i = 1; i < arr.length; i++) {
      const next = arr[i];
      if (next.start <= cur.end) {
        cur.end = Math.max(cur.end, next.end);
        const w = maxWeight(cur.weight, next.weight);
        if (w !== undefined && w !== cur.weight) cur.weight = w;
        joinAnalysis(cur, next);
        if (next.comment.trim() && next.comment !== cur.comment) {
          cur.comment = [cur.comment, next.comment].filter((x) => x.trim()).join('\n\n');
        }
        delete segments[next.id];
      } else {
        cur = segments[next.id];
      }
    }
  }
}

export interface StripeLayout {
  /** Segment-ID → Spalte (0 = ganz rechts/innen) */
  column: Map<ID, number>;
  columns: number;
}

/** Ordnet überlappenden Segmenten unterschiedliche Spalten für Codierstreifen zu. */
export function layoutStripes(segs: Segment[]): StripeLayout {
  const sorted = [...segs].sort((a, b) => a.start - b.start || b.end - a.end);
  const colEnds: number[] = [];
  const column = new Map<ID, number>();
  for (const s of sorted) {
    let col = colEnds.findIndex((end) => end <= s.start);
    if (col === -1) {
      col = colEnds.length;
      colEnds.push(s.end);
    } else {
      colEnds[col] = s.end;
    }
    column.set(s.id, col);
  }
  return { column, columns: colEnds.length };
}

export function clipText(text: string, max = 160): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  let cut = max - 1;
  const c = t.charCodeAt(cut - 1);
  if (c >= 0xd800 && c <= 0xdbff) cut--; // kein halbes Emoji am Ende
  return `${t.slice(0, cut)}…`;
}

/**
 * Ordnet ein Segment einem anderen Code zu. Gewicht, Kommentar und die Felder der
 * zusammenfassenden Inhaltsanalyse bleiben erhalten. Berührt oder überlappt das
 * Segment eine Codierung derselben Person mit dem Zielcode, werden beide vereinigt.
 * Gibt die ID des Ergebnis-Segments zurück.
 */
export function recodeSegment(segments: Record<ID, Segment>, id: ID, codeId: ID): ID | null {
  const s = segments[id];
  if (!s) return null;
  if (s.codeId === codeId) return id;
  const clash = Object.values(segments).some(
    (o) => o.id !== id && o.documentId === s.documentId && o.codeId === codeId && (o.coderId ?? '') === (s.coderId ?? '') && touchesOrOverlaps(o, s),
  );
  if (!clash) {
    s.codeId = codeId;
    return id;
  }
  const old = { ...s };
  delete segments[id];
  const merged = addSegment(segments, old.documentId, codeId, old.start, old.end, old.comment, old.coderId);
  if (merged) {
    const k = segments[merged];
    const w = maxWeight(k.weight, old.weight);
    if (w !== undefined) k.weight = w;
    joinAnalysis(k, old);
  }
  return merged;
}

/**
 * Passt Segmentpositionen an, wenn der Dokumenttext bearbeitet wurde – auch bei
 * Änderungen an mehreren Stellen zugleich (siehe textDiff). Gibt die Anzahl
 * entfernter (leer gewordener) Segmente zurück.
 */
export function adjustSegmentsForEdit(
  segments: Record<ID, Segment>,
  documentId: ID,
  oldText: string,
  newText: string,
): number {
  if (oldText === newText) return 0;
  const hunks = diffHunks(oldText, newText);
  const mapPos = (pos: number, isEnd: boolean) => mapPosition(hunks, pos, isEnd);
  let removed = 0;
  for (const s of Object.values(segments)) {
    if (s.documentId !== documentId) continue;
    const start = mapPos(s.start, false);
    const end = mapPos(s.end, true);
    if (end <= start) {
      delete segments[s.id];
      removed++;
      continue;
    }
    if (start !== s.start) segments[s.id].start = start;
    if (end !== s.end) segments[s.id].end = end;
  }
  return removed;
}
