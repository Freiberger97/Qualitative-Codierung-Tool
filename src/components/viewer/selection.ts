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
  if (!root.contains(node)) return null;
  if (node.nodeType === Node.TEXT_NODE) {
    const span = node.parentElement?.closest('[data-s]');
    if (span && root.contains(span)) {
      const max = textLength(span);
      return spanStart(span) + Math.min(offset, max);
    }
    const para = node.parentElement?.closest('[data-pstart]') as HTMLElement | null;
    if (para) return Number(para.dataset.pstart);
    return null;
  }
  const el = node as Element;
  if (el.matches?.('[data-s]')) {
    // Position zwischen Kindknoten eines Textabschnitts
    return offset === 0 ? spanStart(el) : spanStart(el) + textLength(el);
  }
  const children = el.childNodes;
  if (offset < children.length) {
    const child = children[offset];
    const target =
      child.nodeType === Node.ELEMENT_NODE
        ? (child as Element).matches('[data-s]')
          ? (child as Element)
          : (child as Element).querySelector('[data-s]')
        : null;
    if (target) return spanStart(target);
  }
  // Ende des Elements: letzter Textabschnitt innerhalb
  const spans = el.querySelectorAll?.('[data-s]');
  if (spans && spans.length) {
    const last = spans[spans.length - 1];
    return spanStart(last) + textLength(last);
  }
  const para = (el.closest?.('[data-pstart]') ?? null) as HTMLElement | null;
  if (para) return offset === 0 ? Number(para.dataset.pstart) : Number(para.dataset.pend);
  return null;
}

export interface TextRange {
  start: number;
  end: number;
}

export function selectionToRange(root: HTMLElement): (TextRange & { rect: DOMRect }) | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  const a = pointToOffset(range.startContainer, range.startOffset, root);
  const b = pointToOffset(range.endContainer, range.endOffset, root);
  if (a === null || b === null) return null;
  const start = Math.min(a, b);
  const end = Math.max(a, b);
  if (end <= start) return null;
  return { start, end, rect: range.getBoundingClientRect() };
}

/** Findet Textknoten + lokalen Offset für eine Zeichenposition. */
export function locateOffset(root: HTMLElement, offset: number, preferEnd = false): { node: Node; offset: number } | null {
  const spans = Array.from(root.querySelectorAll<HTMLElement>('[data-s]'));
  let lo = 0;
  let hi = spans.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (spanStart(spans[mid]) <= offset) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (found < 0) return null;
  let span = spans[found];
  let local = offset - spanStart(span);
  // Bei Endpositionen genau auf einer Grenze lieber das Ende des vorherigen Abschnitts nehmen
  if (preferEnd && local === 0 && found > 0) {
    span = spans[found - 1];
    local = textLength(span);
  }
  const text = span.firstChild;
  if (!text || text.nodeType !== Node.TEXT_NODE) return { node: span, offset: 0 };
  return { node: text, offset: Math.min(local, (text.textContent ?? '').length) };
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
