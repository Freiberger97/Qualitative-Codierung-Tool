import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FileText, Link2, Minus, Plus, Maximize, AlertTriangle } from 'lucide-react';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/types/src/display/api';
import type { Code, ID, QDocument, Segment } from '../../model/types';
import { alignPdf, type PdfPiece } from '../../model/pdfAlign';
import { trimRange } from '../../model/segments';
import { withAlpha } from '../../model/colors';
import { loadPdfJs } from '../../io/pdf';
import { loadOriginal, onMediaChange, isOriginalKey } from '../../io/mediaStore';
import { loadUiPref, saveUiPref } from '../../io/persistence';
import { useStore, setPending, select } from '../../store/store';
import { QuickCode } from './QuickCode';
import { usingTouch } from '../touch';
import { linkOriginalInteractive } from './pdfActions';
import { t } from '../../i18n';

/**
 * Ansicht im Originallayout: Seiten des Original-PDF mit eigener, auswählbarer
 * Textebene. Markierungen werden über die Zuordnung PDF ↔ Text (pdfAlign) in
 * Textpositionen übersetzt; gespeichert wird wie immer am Dokumenttext.
 */

interface TextItem {
  str: string;
  transform: number[];
  width: number;
  page: number;
}

interface PageInfo {
  proxy: PDFPageProxy;
  width: number;
  height: number;
  firstItem: number;
  items: TextItem[];
}

interface Loaded {
  pdf: PDFDocumentProxy;
  pages: PageInfo[];
  items: TextItem[];
}

type LoadState = { state: 'loading' } | { state: 'missing' } | { state: 'error'; message: string } | { state: 'ready'; data: Loaded };

const LANE = 150; // Randspalte für Codenamen
const PAD = 24;

function useOriginalPdf(docId: ID): LoadState {
  const [res, setRes] = useState<LoadState>({ state: 'loading' });
  const [version, setVersion] = useState(0);
  useEffect(() => onMediaChange((key) => isOriginalKey(key, docId) && setVersion((v) => v + 1)), [docId]);
  useEffect(() => {
    let alive = true;
    let loaded: Loaded | null = null;
    setRes({ state: 'loading' });
    void (async () => {
      const blob = await loadOriginal(docId);
      if (!alive) return;
      if (!blob) return setRes({ state: 'missing' });
      try {
        const pdfjs = await loadPdfJs();
        const pdf = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false }).promise;
        const pages: PageInfo[] = [];
        const items: TextItem[] = [];
        for (let n = 1; n <= pdf.numPages; n++) {
          const proxy = await pdf.getPage(n);
          const vp = proxy.getViewport({ scale: 1 });
          const content = await proxy.getTextContent();
          const pageItems = content.items
            .filter((i) => 'str' in i)
            .map((i) => {
              const it = i as { str: string; transform: number[]; width: number };
              return { str: it.str, transform: it.transform, width: it.width, page: n };
            });
          pages.push({ proxy, width: vp.width, height: vp.height, firstItem: items.length, items: pageItems });
          items.push(...pageItems);
        }
        loaded = { pdf, pages, items };
        if (alive) setRes({ state: 'ready', data: loaded });
        else void pdf.destroy();
      } catch (e) {
        if (alive) setRes({ state: 'error', message: (e as Error).message });
      }
    })();
    return () => {
      alive = false;
      if (loaded) void loaded.pdf.destroy();
    };
  }, [docId, version]);
  return res;
}

interface Mark {
  segId: ID | null;
  color: string;
  pieces: PdfPiece[];
  label?: string;
  selected?: boolean;
}

export function PdfView({ doc, segs, codes, visible, onShowText }: { doc: QDocument; segs: Segment[]; codes: Record<ID, Code>; visible: Set<ID> | null; onShowText: () => void }) {
  const res = useOriginalPdf(doc.id);
  if (res.state === 'ready') return <PdfPages doc={doc} data={res.data} segs={segs} codes={codes} visible={visible} />;
  return (
    <div className="pdf-status">
      {res.state === 'loading' && <p className="muted">{t("Original wird geladen …")}</p>}
      {res.state === 'error' && (
        <p className="form-error">
          <AlertTriangle size={15} /> {t("Das PDF ließ sich nicht öffnen: {0}", [res.message])}
        </p>
      )}
      {res.state === 'missing' && (
        <>
          <p>
            {t("Das Original „{0}“ ist in diesem Browser nicht vorhanden. Original-PDFs werden nicht mit dem Projekt weitergegeben; verknüpfen Sie Ihre eigene Kopie.", [
              doc.original?.name ?? 'PDF',
            ])}
          </p>
          <button className="primary small" onClick={() => void linkOriginalInteractive(doc.id)}>
            <Link2 size={14} /> {t("PDF auswählen …")}
          </button>
        </>
      )}
      <button className="small" onClick={onShowText}>
        <FileText size={14} /> {t("Zur Textansicht")}
      </button>
    </div>
  );
}

function PdfPages({ doc, data, segs, codes, visible }: { doc: QDocument; data: Loaded; segs: Segment[]; codes: Record<ID, Code>; visible: Set<ID> | null }) {
  const pending = useStore((s) => s.pending);
  const selection = useStore((s) => s.selection);
  const focusTarget = useStore((s) => s.focusTarget);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<number>(() => loadUiPref('global', 'pdfZoom', 0)); // 0 = Seitenbreite
  const [width, setWidth] = useState(800);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const maxW = Math.max(...data.pages.map((p) => p.width));
  const fit = Math.max(0.4, Math.min(2.5, (width - LANE - PAD * 2 - 8) / maxW));
  const scale = zoom || fit;
  const setZoomPref = (z: number) => {
    setZoom(z);
    saveUiPref('global', 'pdfZoom', z);
  };

  const align = useMemo(() => alignPdf(data.items, doc.text), [data, doc.text]);
  const selectedSegId = selection?.kind === 'segment' ? selection.id : null;
  const docPending = pending?.documentId === doc.id ? pending : null;

  // Markierungen je Seite
  const marksByPage = useMemo(() => {
    const m = new Map<number, Mark[]>();
    const add = (mark: Mark) => {
      const pages = new Set(mark.pieces.map((p) => data.items[p.item].page));
      let first = true;
      for (const pg of pages) {
        const arr = m.get(pg) ?? [];
        arr.push({ ...mark, pieces: mark.pieces.filter((p) => data.items[p.item].page === pg), label: first ? mark.label : undefined });
        m.set(pg, arr);
        first = false;
      }
    };
    for (const s of segs) {
      const c = codes[s.codeId];
      if (!c || (visible && !visible.has(s.codeId))) continue;
      add({ segId: s.id, color: c.color, pieces: align.toPdf(s.start, s.end), label: c.name, selected: s.id === selectedSegId });
    }
    if (docPending) add({ segId: null, color: '', pieces: align.toPdf(docPending.start, docPending.end) });
    return m;
  }, [segs, codes, visible, align, data, selectedSegId, docPending]);

  // zur Fundstelle springen („Im Dokument zeigen“)
  useEffect(() => {
    if (!focusTarget || focusTarget.documentId !== doc.id) return;
    const [first] = align.toPdf(focusTarget.start, focusTarget.end);
    if (!first) return;
    const page = data.items[first.item].page;
    contentRef.current?.querySelector(`[data-page="${page}"]`)?.scrollIntoView({ block: 'start' });
  }, [focusTarget, doc.id, align, data]);

  const docRangeOfSelection = useCallback((): { start: number; end: number; rect: DOMRect } | null => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount || !contentRef.current) return null;
    const range = sel.getRangeAt(0);
    if (!contentRef.current.contains(range.commonAncestorContainer)) return null;
    const a = pointOf(range.startContainer, range.startOffset, 'start');
    const b = pointOf(range.endContainer, range.endOffset, 'end');
    if (!a || !b) return null;
    const r = align.toDoc(a.item, a.char, b.item, b.char);
    if (!r) return null;
    const [start, end] = trimRange(doc.text, r.start, r.end);
    if (end <= start) return null;
    return { start, end, rect: range.getBoundingClientRect() };
  }, [align, doc.text]);

  /** aktuelle Markierung im PDF als Textbereich übernehmen (öffnet das Schnellcodier-Fenster) */
  const capture = useCallback((): boolean => {
    const r = docRangeOfSelection();
    if (!r || !contentRef.current) return false;
    const content = contentRef.current.getBoundingClientRect();
    setPending({
      documentId: doc.id,
      start: r.start,
      end: r.end,
      rect: { left: r.rect.left - content.left, right: r.rect.right - content.left, top: r.rect.top - content.top, bottom: r.rect.bottom - content.top },
    });
    return true;
  }, [docRangeOfSelection, doc.id]);

  // Tablet: Markierungen per Finger lösen kein mouseup aus – über selectionchange erkennen
  useEffect(() => {
    let timer: number | undefined;
    const onSel = () => {
      if (!usingTouch()) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.anchorNode || !contentRef.current?.contains(sel.anchorNode)) return;
        capture();
      }, 350);
    };
    document.addEventListener('selectionchange', onSel);
    return () => {
      document.removeEventListener('selectionchange', onSel);
      window.clearTimeout(timer);
    };
  }, [capture]);

  const onMouseUp = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('.quick-code, .pdf-label')) return;
    if (capture()) return;
    if (e.button !== 0) return;
    // Klick auf codierten Text wählt das Segment
    const pos = caretAt(e.clientX, e.clientY);
    const p = pos && pointOf(pos.node, pos.offset, 'start');
    const at = p && align.toDoc(p.item, p.char, p.item, p.char + 1);
    const hit = at ? segs.filter((s) => s.start <= at.start && s.end >= at.end && (!visible || visible.has(s.codeId))).sort((x, y) => x.end - x.start - (y.end - y.start))[0] : null;
    if (hit) select({ kind: 'segment', id: hit.id });
    else if (docPending) setPending(null);
  };

  // Schnellcodier-Fenster positionieren
  let qc: { top: number; left: number; above: boolean } | null = null;
  if (docPending?.rect && contentRef.current && scrollRef.current) {
    const w = contentRef.current.clientWidth;
    const contentTop = contentRef.current.getBoundingClientRect().top;
    const view = scrollRef.current.getBoundingClientRect();
    const spaceBelow = view.bottom - (contentTop + docPending.rect.bottom);
    const spaceAbove = contentTop + docPending.rect.top - view.top;
    const above = spaceBelow < 380 && spaceAbove > spaceBelow;
    qc = { left: Math.max(8, Math.min(docPending.rect.left, w - 330)), top: above ? docPending.rect.top - 8 : docPending.rect.bottom + 8, above };
  }

  const coverage = align.docCoverage;

  return (
    <>
      <div className="pdf-toolbar">
        <button className="icon-btn" title={t("Verkleinern")} aria-label={t("Verkleinern")} onClick={() => setZoomPref(Math.max(0.4, +(scale - 0.1).toFixed(2)))}>
          <Minus size={15} />
        </button>
        <span className="small muted zoom-label">{Math.round(scale * 100)} %</span>
        <button className="icon-btn" title={t("Vergrößern")} aria-label={t("Vergrößern")} onClick={() => setZoomPref(Math.min(3, +(scale + 0.1).toFixed(2)))}>
          <Plus size={15} />
        </button>
        <button className={`icon-btn ${zoom === 0 ? 'toggled' : ''}`} title={t("Seitenbreite")} aria-label={t("Seitenbreite")} onClick={() => setZoomPref(0)}>
          <Maximize size={15} />
        </button>
        <span className="small muted">
          {t("{0} Seiten · Markieren und codieren wie im Text", [data.pages.length])}
        </span>
        {coverage < 0.97 && (
          <span className="small pdf-warn" title={t("Nur übereinstimmende Stellen lassen sich im PDF markieren und anzeigen.")}>
            <AlertTriangle size={13} />{' '}
            {coverage < 0.5
              ? t("Text und PDF stimmen kaum überein ({0} %).", [Math.round(coverage * 100)])
              : t("Der Text wurde nach dem Import geändert (z. B. anonymisiert); das PDF zeigt den ursprünglichen Inhalt.")}
          </span>
        )}
      </div>
      <div className="viewer-scroll pdf-scroll" ref={scrollRef} tabIndex={0} aria-label={t("Original-PDF")}>
        <div className="pdf-content" ref={contentRef} onMouseUp={onMouseUp}>
          {data.pages.map((p, k) => (
            <PdfPage
              key={k}
              info={p}
              n={k + 1}
              scale={scale}
              marks={marksByPage.get(k + 1) ?? NO_MARKS}
              onLabel={(id) => select({ kind: 'segment', id })}
            />
          ))}
          {docPending && qc && <QuickCode top={qc.top} left={qc.left} above={qc.above} onExpand={(start, end) => setPending({ ...docPending, start, end })} />}
        </div>
      </div>
    </>
  );
}

const NO_MARKS: Mark[] = [];

/** Position (Textstück, Zeichen) zu einem Punkt einer DOM-Auswahl */
function pointOf(node: Node, offset: number, which: 'start' | 'end'): { item: number; char: number } | null {
  if (node.nodeType === Node.TEXT_NODE) {
    const span = node.parentElement?.closest<HTMLElement>('[data-i]');
    return span ? { item: Number(span.dataset.i), char: offset } : null;
  }
  const el = node as HTMLElement;
  if (el.dataset?.i) return { item: Number(el.dataset.i), char: offset > 0 ? (el.textContent?.length ?? 0) : 0 };
  const kids = Array.from(el.childNodes ?? []) as HTMLElement[];
  if (which === 'start') {
    for (let k = offset; k < kids.length; k++) if (kids[k].dataset?.i) return { item: Number(kids[k].dataset.i), char: 0 };
  } else {
    for (let k = Math.min(offset, kids.length) - 1; k >= 0; k--) if (kids[k].dataset?.i) return { item: Number(kids[k].dataset.i), char: kids[k].textContent?.length ?? 0 };
  }
  return null;
}

function caretAt(x: number, y: number): { node: Node; offset: number } | null {
  const d = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  if (d.caretPositionFromPoint) {
    const p = d.caretPositionFromPoint(x, y);
    return p ? { node: p.offsetNode, offset: p.offset } : null;
  }
  const r = d.caretRangeFromPoint?.(x, y);
  return r ? { node: r.startContainer, offset: r.startOffset } : null;
}

let measureCtx: CanvasRenderingContext2D | null = null;

/** Eigene Textebene: ein Span je Textstück, Breite an das PDF angepasst */
async function buildTextLayer(el: HTMLDivElement, info: PageInfo, scale: number) {
  const { Util } = await loadPdfJs();
  const viewport = info.proxy.getViewport({ scale });
  measureCtx ??= document.createElement('canvas').getContext('2d');
  const frag = document.createDocumentFragment();
  info.items.forEach((it, k) => {
    if (!it.str) return;
    const tx = Util.transform(viewport.transform, it.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]);
    if (!fontHeight) return;
    const angle = Math.atan2(tx[1], tx[0]);
    const span = document.createElement('span');
    span.textContent = it.str;
    span.dataset.i = String(info.firstItem + k);
    const ascent = fontHeight * 0.82;
    span.style.left = `${tx[4] + (angle ? ascent * Math.sin(angle) : 0)}px`;
    span.style.top = `${tx[5] - (angle ? ascent * Math.cos(angle) : ascent)}px`;
    span.style.fontSize = `${fontHeight}px`;
    let transform = angle ? `rotate(${angle}rad) ` : '';
    if (measureCtx) {
      measureCtx.font = `${fontHeight}px sans-serif`;
      const measured = measureCtx.measureText(it.str).width;
      const target = it.width * scale;
      if (measured > 0 && target > 0) transform += `scaleX(${target / measured})`;
    }
    if (transform) span.style.transform = transform;
    frag.appendChild(span);
  });
  el.textContent = '';
  el.appendChild(frag);
}

interface Rect {
  key: string;
  left: number;
  top: number;
  width: number;
  height: number;
  color: string;
  segId: ID | null;
  selected?: boolean;
}

const PdfPage = memo(function PdfPage({
  info,
  n,
  scale,
  marks,
  onLabel,
}: {
  info: PageInfo;
  n: number;
  scale: number;
  marks: Mark[];
  onLabel: (segId: ID) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [layerVersion, setLayerVersion] = useState(0);
  const [rects, setRects] = useState<Rect[]>([]);
  const w = Math.floor(info.width * scale);
  const h = Math.floor(info.height * scale);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: '900px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Seite zeichnen, solange sie in der Nähe des sichtbaren Bereichs ist
  useEffect(() => {
    const cv = canvas.current;
    const tl = layer.current;
    if (!cv || !tl) return;
    if (!near) {
      cv.width = 0;
      cv.height = 0;
      tl.textContent = '';
      setRects([]);
      return;
    }
    let cancelled = false;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const viewport = info.proxy.getViewport({ scale });
    cv.width = Math.floor(viewport.width * dpr);
    cv.height = Math.floor(viewport.height * dpr);
    const ctx = cv.getContext('2d');
    const task = ctx ? info.proxy.render({ canvasContext: ctx, viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined }) : null;
    task?.promise.catch(() => undefined);
    void buildTextLayer(tl, info, scale).then(() => !cancelled && setLayerVersion((v) => v + 1));
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [near, scale, info]);

  // Hervorhebungen aus den Zeichenbereichen der Textebene messen
  useLayoutEffect(() => {
    const tl = layer.current;
    const box = wrap.current?.getBoundingClientRect();
    if (!tl || !box || !near || !tl.firstChild) return;
    const out: Rect[] = [];
    const range = document.createRange();
    marks.forEach((m, mi) => {
      for (const p of m.pieces) {
        const span = tl.querySelector(`[data-i="${p.item}"]`);
        const node = span?.firstChild;
        if (!node || node.nodeType !== Node.TEXT_NODE) continue;
        const len = node.textContent?.length ?? 0;
        try {
          range.setStart(node, Math.min(p.from, len));
          range.setEnd(node, Math.min(p.to, len));
        } catch {
          continue;
        }
        Array.from(range.getClientRects()).forEach((r, k) =>
          out.push({
            key: `${mi}-${p.item}-${k}`,
            left: r.left - box.left,
            top: r.top - box.top,
            width: r.width,
            height: r.height,
            color: m.color,
            segId: m.segId,
            selected: m.selected,
          }),
        );
      }
    });
    setRects(out);
  }, [marks, layerVersion, near]);

  // Codenamen in der Randspalte (erste Zeile des Segments, ohne Überlappung)
  const labels = useMemo(() => {
    const firsts = new Map<string, Rect & { label: string }>();
    for (const m of marks) {
      if (!m.label || !m.segId) continue;
      const r = rects.find((x) => x.segId === m.segId);
      if (r && !firsts.has(m.segId)) firsts.set(m.segId, { ...r, label: m.label });
    }
    let y = -Infinity;
    return [...firsts.values()]
      .sort((a, b) => a.top - b.top)
      .map((r) => {
        y = Math.max(r.top, y + 20);
        return { ...r, top: y };
      });
  }, [marks, rects]);

  return (
    <div className="pdf-page-row" data-page={n}>
      <div className="pdf-page" ref={wrap} style={{ width: w, height: h }}>
        <canvas ref={canvas} style={{ width: w, height: h }} />
        <div className="pdf-hl-layer" aria-hidden="true">
          {rects.map((r) => (
            <div
              key={r.key}
              className={`pdf-hl ${r.segId ? '' : 'pending'} ${r.selected ? 'selected' : ''}`}
              style={{
                left: r.left,
                top: r.top,
                width: r.width,
                height: r.height,
                background: r.segId ? withAlpha(r.color, r.selected ? 0.55 : 0.3) : undefined,
                boxShadow: r.segId ? `inset 0 -2px 0 ${r.color}` : undefined,
              }}
            />
          ))}
        </div>
        <div className="pdf-text-layer" ref={layer} />
        <span className="pdf-page-no small muted">{n}</span>
      </div>
      <div className="pdf-lane" style={{ height: h }}>
        {labels.map((l) => (
          <button
            key={l.segId!}
            className={`pdf-label ${l.selected ? 'selected' : ''}`}
            style={{ top: l.top, borderLeftColor: l.color }}
            onClick={() => onLabel(l.segId!)}
            title={l.label}
          >
            {l.label}
          </button>
        ))}
      </div>
    </div>
  );
});
