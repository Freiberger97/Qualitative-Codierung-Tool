import type { ID, Segment } from './types';
import { uid, nowIso } from './ids';
import { t } from '../i18n';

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
  while (e < text.length) {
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
function joinAnalysis(target: Segment, other: Segment) {
  for (const f of ANALYSIS_FIELDS) {
    const a = target[f]?.trim();
    const b = other[f]?.trim();
    if (b && a !== b) target[f] = a ? `${a} / ${b}` : b;
  }
}

/** Beim Vereinigen zweier Segmente bleibt das höhere Gewicht erhalten. */
function maxWeight(a: number | undefined, b: number | undefined): number | undefined {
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
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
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
 * Passt Segmentpositionen an, wenn der Dokumenttext bearbeitet wurde.
 * Ermittelt den geänderten Bereich über gemeinsames Präfix/Suffix.
 * Gibt die Anzahl entfernter (leer gewordener) Segmente zurück.
 */
export function adjustSegmentsForEdit(
  segments: Record<ID, Segment>,
  documentId: ID,
  oldText: string,
  newText: string,
): number {
  if (oldText === newText) return 0;
  let prefix = 0;
  const maxPrefix = Math.min(oldText.length, newText.length);
  while (prefix < maxPrefix && oldText.charCodeAt(prefix) === newText.charCodeAt(prefix)) prefix++;
  let suffix = 0;
  const maxSuffix = Math.min(oldText.length, newText.length) - prefix;
  while (
    suffix < maxSuffix &&
    oldText.charCodeAt(oldText.length - 1 - suffix) === newText.charCodeAt(newText.length - 1 - suffix)
  )
    suffix++;
  const oldEnd = oldText.length - suffix; // geänderter Bereich alt: [prefix, oldEnd)
  const newEnd = newText.length - suffix; // neu: [prefix, newEnd)
  const delta = newEnd - oldEnd;
  const mapPos = (pos: number, isEnd: boolean): number => {
    // Einfügung direkt am Segmentanfang gehört vor das Segment, am Segmentende nicht hinein.
    if (isEnd ? pos <= prefix : pos < prefix) return pos;
    if (pos >= oldEnd) return pos + delta;
    if (pos === prefix) return pos;
    // innerhalb des geänderten Bereichs
    return isEnd ? newEnd : prefix;
  };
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
