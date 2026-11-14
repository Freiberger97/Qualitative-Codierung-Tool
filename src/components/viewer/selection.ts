/**
 * Abbildung zwischen DOM-Auswahl und Zeichenpositionen im Dokumenttext.
 * Jeder Textabschnitt steckt in einem Element mit `data-s` (Startposition),
 * jeder Absatz in einem Element mit `data-pstart` / `data-pend`.
 */

function spanStart(el: Element): number {
  return Number((el as HTMLElement).dataset.s);
}

function textLength(el: Element): number {
  return el.textContent?.length ?? 0;
}

export function pointToOffset(node: Node, offset: number, root: HTMLElement): number | null {
  // Häufigster Fall: Position innerhalb eines Textabschnitts
  if (node.nodeType === Node.TEXT_NODE && root.contains(node)) {
    const span = node.parentElement?.closest('[data-s]');
    if (span && root.contains(span)) return spanStart(span) + Math.min(offset, textLength(span));
  }
  if (node.nodeType === Node.ELEMENT_NODE && (node as Element).matches?.('[data-s]') && root.contains(node)) {
    const el = node as Element;
    return offset === 0 ? spanStart(el) : spanStart(el) + textLength(el);
  }
  // Sonst (Absatz-Container, Absatznummer, außerhalb des Textes – z. B. nach Dreifachklick):
  // ersten Textabschnitt suchen, der an oder nach dieser Position beginnt.
  const spans = root.querySelectorAll('[data-s]');
  if (!spans.length) return null;
  const probe = document.createRange();
  try {
    probe.setStart(node, offset);
  } catch {
    return null;
  }
  probe.collapse(true);
  let lo = 0;
  let hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    // -1: Abschnittsanfang liegt vor der Position
    if (probe.comparePoint(spans[mid], 0) < 0) lo = mid + 1;
    else hi = mid;
  }
  if (lo < spans.length) return spanStart(spans[lo]);
  const last = spans[spans.length - 1];
  return spanStart(last) + textLength(last);
}

export interface TextRange {
  start: number;
  end: number;
}

export function selectionToRange(root: HTMLElement): (TextRange & { rect: DOMRect }) | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  if (!range.intersectsNode(root)) return null;
  const a = pointToOffset(range.startContainer, range.startOffset, root);
  const b = pointToOffset(range.endContainer, range.endOffset, root);
  if (a === null || b === null) return null;
  const start = Math.min(a, b);
  const end = Math.max(a, b);
  if (end <= start) return null;
  return { start, end, rect: range.getBoundingClientRect() };
}

/** Findet Textknoten + lokalen Offset für eine Zeichenposition. */
/**
 * Positionssuche für viele Abfragen: Die Textabschnitte werden einmal
 * gesammelt (statt bei jeder Abfrage erneut) – wichtig bei langen Dokumenten.
 */
export function offsetLocator(root: HTMLElement): (offset: number, preferEnd?: boolean) => { node: Node; offset: number } | null {
  const spans = Array.from(root.querySelectorAll<HTMLElement>('[data-s]'));
  const starts = spans.map(spanStart);
  return (offset, preferEnd = false) => {
    let lo = 0;
    let hi = spans.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (starts[mid] <= offset) {
        found = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (found < 0) return null;
    let span = spans[found];
    let local = offset - starts[found];
    // Bei Endpositionen genau auf einer Grenze lieber das Ende des vorherigen Abschnitts nehmen
    if (preferEnd && local === 0 && found > 0) {
      span = spans[found - 1];
      local = textLength(span);
    }
    const text = span.firstChild;
    if (!text || text.nodeType !== Node.TEXT_NODE) return { node: span, offset: 0 };
    return { node: text, offset: Math.min(local, (text.textContent ?? '').length) };
  };
}

export function locateOffset(root: HTMLElement, offset: number, preferEnd = false): { node: Node; offset: number } | null {
  return offsetLocator(root)(offset, preferEnd);
}

export function rangeFor(root: HTMLElement, start: number, end: number): Range | null {
  const a = locateOffset(root, start);
  const b = locateOffset(root, end, true);
  if (!a || !b) return null;
  const r = document.createRange();
  try {
    r.setStart(a.node, a.offset);
    r.setEnd(b.node, b.offset);
  } catch {
    return null;
  }
  return r;
}

/** Setzt die Browser-Auswahl auf einen Textbereich. */
export function selectRange(root: HTMLElement, start: number, end: number): DOMRect | null {
  const r = rangeFor(root, start, end);
  if (!r) return null;
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(r);
  return r.getBoundingClientRect();
}
