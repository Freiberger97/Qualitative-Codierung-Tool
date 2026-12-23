import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import {
  Highlighter,
  EyeOff,
  Target,
  Minus,
  Plus,
  Tags,
  FileEdit,
  ChevronLeft,
  ChevronRight,
  Upload,
  ClipboardPaste,
  MessageSquareText,
  Zap,
  Quote,
  Trash2,
  MousePointerClick,
  Headphones,
  Play,
  Link2,
  FileAudio,
  Mic,
  ListVideo,
  SkipForward,
  CircleCheck,
} from 'lucide-react';
import type { Code, Coder, ID, Project, QDocument, Segment } from '../../model/types';
import { coderName, initials } from '../../model/coders';
import { getCoderIdentity } from '../../io/participant';
import { splitParagraphs, layoutStripes, type Paragraph } from '../../model/segments';
import { withAlpha } from '../../model/colors';
import { getDescendantIds } from '../../model/codeTree';
import { wordCount } from '../../model/stats';
import { allDocumentsOrdered } from '../../model/projectOps';
import { isPhone } from '../layout/phone';
import { useStore, setPending, select, openDocument, setGlobalPref, setCoderFilter, type HighlightMode } from '../../store/store';
import { useProject, useViewProject, segmentsOfDocuments, treeIndex } from '../../store/derived';
import * as A from '../../store/actions';
import { selectionToRange, selectRange, locateOffset, offsetLocator, rangeFor } from './selection';
import { QuickCode } from './QuickCode';
import { useKeptScroll } from './keptScroll';
import { SELECTION_MIME } from '../dnd';
import { menuJustClosed, openMenu, type MenuItem } from '../common/Menu';
import { pickCode, ROOT_CHOICE } from '../common/CodePicker';
import { promptDialog } from '../common/modal';
import { importDocumentsInteractive, newDocumentFromText, editDocumentText } from '../documents/DocumentPanel';
import { loadUiPref, saveUiPref } from '../../io/persistence';
import { documentSpeakers, isInterviewer } from '../../model/speakers';
import { usingTouch } from '../touch';
import { segClass, segIdOfClass } from './segClass';
import { mayEditCodebook } from '../../model/codebookLock';
import { t as tr, locale, tn } from '../../i18n';
import { findTimeMarks, offsetAtTime, timeAt, formatClock, maskedText, type TimeMark } from '../../model/timecodes';
import { MediaBar } from '../media/MediaBar';
import { seekMedia, useMediaDerived } from '../../store/mediaService';
import { importTranscriptInteractive, linkMediaInteractive, unlinkMediaInteractive } from '../media/mediaActions';
import { openTranscribe } from '../media/TranscribeDialog';
import { PdfView } from './PdfView';
import { codableRange, codableSpan, coverage, isDone, nextUncoded } from '../../model/progress';
import { toast } from '../../store/store';
import { MOD_ALT } from '../keys';

const STRIPE_COL = 11;
const LABEL_LANE = 150;
/** Abstand des Schnellcodier-Fensters zur Markierung und zum Rand der Ansicht */
const QC_GAP = 8;
/** … auf Touch: unter der Markierung hängen die Anfasser, darüber steht die Leiste des Systems */
const QC_GAP_TOUCH_BELOW = 30;
const QC_GAP_TOUCH_ABOVE = 64;
/** so viel Höhe braucht das Schnellcodier-Fenster mindestens (Kopf, Suchfeld, zwei bis drei Codes, Fußzeile) */
const QC_MIN_HEIGHT = 250;
/**
 * CSS Custom Highlight API (Chromium ≥ 105, Safari ≥ 17.2, Firefox ≥ 140): Der Browser hebt einen
 * Textbereich hervor, ohne dass der Text dafür in eigene <span> zerlegt wird.
 */
const CAN_HIGHLIGHT = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';
const PENDING_HIGHLIGHT = 'qc-pending';

/* ------------------------------------------------------------------ */
/* Absatz                                                              */
/* ------------------------------------------------------------------ */

interface ParagraphProps {
  para: Paragraph;
  text: string;
  segs: Segment[];
  codes: Record<ID, Code>;
  visible: Set<ID> | null; // null = alle
  mode: HighlightMode;
  pStart: number; // Markierung innerhalb des Absatzes oder -1
  pEnd: number;
  /** Beitrag der Interviewenden (kann abgeblendet werden) */
  interviewer?: boolean;
  /** Zeitmarken in diesem Absatz */
  marks?: readonly TimeMark[];
  /** Absatz wird gerade abgespielt */
  playing?: boolean;
}

const ParagraphView = memo(function ParagraphView({ para, text, segs, codes, visible, mode, pStart, pEnd, interviewer, marks, playing }: ParagraphProps) {
  const points = new Set<number>([para.start, para.end]);
  if (marks)
    for (const m of marks) {
      points.add(Math.max(para.start, m.start));
      points.add(Math.min(para.end, m.end));
    }
  for (const s of segs) {
    if (s.start > para.start && s.start < para.end) points.add(s.start);
    if (s.end > para.start && s.end < para.end) points.add(s.end);
  }
  if (pStart >= 0) {
    points.add(pStart);
    points.add(pEnd);
  }
  const sorted = Array.from(points).sort((a, b) => a - b);
  const spans: JSX.Element[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (b <= a) continue;
    const covering = segs.filter((s) => s.start <= a && s.end >= b);
    let cls = 'tx';
    for (const s of covering) cls += ` ${segClass(s.id)}`;
    if (pStart >= 0 && a >= pStart && b <= pEnd) cls += ' pending';
    const mark = marks?.find((m) => m.start <= a && m.end >= b);
    let style: CSSProperties | undefined;
    if (mode !== 'none') {
      const vis = covering
        .filter((s) => codes[s.codeId] && (!visible || visible.has(s.codeId)))
        .sort((x, y) => x.end - x.start - (y.end - y.start));
      if (vis.length) {
        const shadows = vis
          .slice(0, 4)
          // ab drei Codes dünnere Linien – sonst wächst der Stapel in die Schrift und sieht aus wie durchgestrichen
          .map((s, k) => `inset 0 -${(vis.length > 2 ? 1 : 2) * (k + 1)}px 0 0 ${codes[s.codeId].color}`)
          .join(', ');
        style = { backgroundColor: withAlpha(codes[vis[0].codeId].color, vis.length > 1 ? 0.26 : 0.18), boxShadow: shadows };
        cls += ' coded';
      }
    }
    if (mark) cls += ' ts';
    spans.push(
      <span
        key={a}
        data-s={a}
        className={cls}
        style={style}
        data-t={mark ? mark.t : undefined}
        data-clock={mark && a === Math.max(para.start, mark.start) ? formatClock(mark.t) : undefined}
        title={mark ? tr("Zeitmarke {0}", [formatClock(mark.t)]) : undefined}
      >
        {text.slice(a, b)}
      </span>,
    );
  }
  if (spans.length === 0)
    spans.push(
      <span key="empty" data-s={para.start} className="tx empty">
        {''}
      </span>,
    );
  return (
    <div className={`para${interviewer ? ' interviewer' : ''}${playing ? ' playing' : ''}`} data-pstart={para.start} data-pend={para.end}>
      <span className="pnum" data-pindex={para.index} title={tr("Klicken: Absatz markieren · Umschalt+Klick: erweitern")}>
        {para.index + 1}
      </span>
      <div className="ptext">{spans}</div>
    </div>
  );
});

/* ------------------------------------------------------------------ */
/* Codierstreifen                                                      */
/* ------------------------------------------------------------------ */

interface StripePos {
  seg: Segment;
  top: number;
  bottom: number;
  col: number;
  labelTop: number;
}

function Stripes({
  positions,
  columns,
  codes,
  showLabels,
  selectedSegmentId,
  coders,
}: {
  positions: StripePos[];
  columns: number;
  codes: Record<ID, Code>;
  showLabels: boolean;
  selectedSegmentId: ID | null;
  /** nur gesetzt, wenn mehrere Personen sichtbar sind → Kürzel an den Beschriftungen */
  coders: Record<ID, Coder> | null;
}) {
  const width = columns * STRIPE_COL;
  return (
    <div className="stripe-margin" style={{ width: width + (showLabels ? LABEL_LANE : 0) + 12 }}>
      {positions.map((p) => {
        const c = codes[p.seg.codeId];
        if (!c) return null;
        const sel = p.seg.id === selectedSegmentId;
        const handlers = {
          onMouseEnter: () => useStore.setState({ hoverSegmentId: p.seg.id }),
          onMouseLeave: () => useStore.setState({ hoverSegmentId: null }),
          onClick: () => select({ kind: 'segment', id: p.seg.id }),
          onContextMenu: (e: MouseEvent) => {
            e.preventDefault();
            segmentMenu(p.seg.id, e.clientX, e.clientY);
          },
        };
        return (
          <div key={p.seg.id}>
            <div
              className={`stripe ${sel ? 'selected' : ''}`}
              style={{ top: p.top, height: Math.max(6, p.bottom - p.top), left: 6 + p.col * STRIPE_COL, background: c.color }}
              title={`${c.name}${p.seg.comment ? `\n💬 ${p.seg.comment}` : ''}`}
              {...handlers}
            />
            {showLabels && (
              <div
                className={`stripe-label ${sel ? 'selected' : ''}`}
                style={{ top: p.labelTop, left: width + 10, borderLeftColor: c.color }}
                title={`${c.name}${p.seg.comment ? `\n💬 ${p.seg.comment}` : ''}`}
                {...handlers}
              >
                {coders && (
                  <i className="stripe-coder" style={{ background: (p.seg.coderId && coders[p.seg.coderId]?.color) || '#9aa1ab' }}>
                    {p.seg.coderId && coders[p.seg.coderId] ? initials(coders[p.seg.coderId].name) : '–'}
                  </i>
                )}
                {p.seg.comment && <MessageSquareText size={11} />}
                <span>{c.name}</span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Detailbereich öffnen und gleich in das Kommentarfeld springen */
function editComment(id: ID) {
  select({ kind: 'segment', id }, { open: true });
  let tries = 0;
  const focus = () => {
    const field = document.querySelector<HTMLElement>(`[data-comment-of="${id}"] textarea`);
    if (field) field.focus();
    else if (tries++ < 20) requestAnimationFrame(focus);
  };
  requestAnimationFrame(focus);
}

function segmentMenu(id: ID, x: number, y: number) {
  const p = useStore.getState().project!;
  const s = p.segments[id];
  if (!s) return;
  const c = p.codes[s.codeId];
  openMenu({ x, y }, [
    { header: c?.name ?? tr("Segment") },
    { label: tr("Segment auswählen"), icon: <MousePointerClick size={15} />, onClick: () => select({ kind: 'segment', id }, { open: true }) },
    { label: tr("Kommentar bearbeiten"), icon: <MessageSquareText size={15} />, onClick: () => editComment(id) },
    { label: tr("Als Ankerbeispiel übernehmen"), icon: <Quote size={15} />, onClick: () => A.addAnchorExample(id) },
    { label: tr("Code ändern …"), icon: <Tags size={15} />, onClick: () => A.changeSegmentCode(id) },
    { divider: true },
    { label: tr("Codierung entfernen"), icon: <Trash2 size={15} />, danger: true, onClick: () => A.removeSegment(id) },
  ]);
}

/* ------------------------------------------------------------------ */
/* Haupt-Komponente                                                    */
/* ------------------------------------------------------------------ */

export function DocumentViewer() {
  const project = useProject();
  const docId = useStore((s) => s.activeDocumentId);
  const doc = docId ? project.documents[docId] : undefined;
  if (!doc) return <NoDocument />;
  return <DocumentView key={doc.id} doc={doc} />;
}

function NoDocument() {
  const count = useStore((s) => Object.keys(s.project!.documents).length);
  return (
    <div className="view-empty">
      <Highlighter size={36} />
      <h2>{count ? tr("Dokument auswählen") : tr("Dokumente importieren")}</h2>
      <p className="muted">
        {count
          ? tr("Wählen Sie ein Dokument aus, um es zu lesen und zu codieren.")
          : tr("Importieren Sie Interviews, Protokolle oder andere Texte (DOCX, PDF, RTF, TXT, Markdown, HTML) – oder fügen Sie Text direkt ein.")}
      </p>
      {!count && (
        <div className="row-gap">
          <button className="primary" onClick={() => importDocumentsInteractive()}>
            <Upload size={15} /> {tr("Dateien importieren")}
          </button>
          <button onClick={newDocumentFromText}>
            <ClipboardPaste size={15} /> {tr("Text einfügen")}
          </button>
        </div>
      )}
    </div>
  );
}

/** Zuletzt angesprungene Fundstelle: Beim Wechsel zurück ins Dokument gilt die Leseposition, nicht noch einmal der alte Sprung */
let reachedFocus = -1;

function DocumentView({ doc }: { doc: QDocument }) {
  const project = useViewProject();
  const pending = useStore((s) => s.pending);
  const selection = useStore((s) => s.selection);
  const mode = useStore((s) => s.highlightMode);
  const fontSize = useStore((s) => s.fontSize);
  const hoverSegmentId = useStore((s) => s.hoverSegmentId);
  const focusTarget = useStore((s) => s.focusTarget);
  // Codenamen am Rand: auf dem Handy erst auf Wunsch – sie nähmen dem Text ein Drittel der Breite
  const [showLabels, setShowLabels] = useState(() => loadUiPref('global', 'stripeLabels', !isPhone()));
  const [quickEnabled, setQuickEnabled] = useState(() => loadUiPref('global', 'quickCode', true));
  const contentRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const anchorPara = useRef<number | null>(null);
  const [positions, setPositions] = useState<StripePos[]>([]);
  const [layoutTick, setLayoutTick] = useState(0);

  const paras = useMemo(() => splitParagraphs(doc.text), [doc.text]);
  /* ---------- Zeitmarken und Aufnahme ---------- */
  const marks = useMemo(() => findTimeMarks(doc.text), [doc.text]);
  const marksByPara = useMemo(() => {
    const m = new Map<number, TimeMark[]>();
    let i = 0;
    for (const p of paras) {
      while (i < marks.length && marks[i].end <= p.start) i++;
      const arr: TimeMark[] = [];
      for (let j = i; j < marks.length && marks[j].start < p.end; j++) arr.push(marks[j]);
      if (arr.length) m.set(p.index, arr);
    }
    return m;
  }, [paras, marks]);
  const hasMedia = !!doc.media;
  const [preferPdf, setPreferPdf] = useState(() => loadUiPref('global', 'pdfOriginal', false));
  const showPdf = !!doc.original && preferPdf;
  const setPdfMode = (on: boolean) => {
    setPreferPdf(on);
    saveUiPref('global', 'pdfOriginal', on);
  };
  const playingPara = useMediaDerived(doc.id, (time) => {
    if (!hasMedia || time === null || !marks.length) return -1;
    const off = offsetAtTime(marks, time) ?? 0;
    // erster nicht leerer Absatz, der hinter der Zeitmarke noch Text hat
    let lo = 0;
    let hi = paras.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (paras[mid].end > off) {
        found = mid;
        hi = mid - 1;
      } else lo = mid + 1;
    }
    while (found >= 0 && found < paras.length && paras[found].end <= paras[found].start) found++;
    return found < paras.length ? found : -1;
  });
  const [follow, setFollow] = useState(() => loadUiPref('global', 'mediaFollow', true));
  useEffect(() => {
    if (!follow || playingPara < 0) return;
    const el = textRef.current?.querySelector(`.para[data-pstart="${paras[playingPara]?.start}"]`);
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [playingPara, follow, paras]);
  const playFrom = (offset: number) => seekMedia(doc.id, timeAt(marks, offset), true);

  const dimInterviewer = useStore((s) => s.dimInterviewer);
  const speakerRoles = project.speakerRoles;
  const interviewerParas = useMemo(() => {
    const set = new Set<number>();
    if (!dimInterviewer) return set;
    const roleProject = { speakerRoles } as Project;
    for (const sp of documentSpeakers(doc)) if (sp.speaker && isInterviewer(roleProject, sp.speaker)) set.add(sp.paragraph.index);
    return set;
  }, [doc, dimInterviewer, speakerRoles]);
  const docSegs = segmentsOfDocuments(project.segments).get(doc.id) ?? EMPTY;
  // je Absatz die berührenden Segmente – unveränderte Absätze behalten dasselbe Array,
  // damit bei einer neuen Codierung nur die betroffenen Absätze neu gezeichnet werden
  const prevByPara = useRef<Map<number, Segment[]>>(new Map());
  const segsByPara = useMemo(() => {
    const m = new Map<number, Segment[]>();
    const prev = prevByPara.current;
    let i = 0;
    for (const p of paras) {
      const arr: Segment[] = [];
      // docSegs ist nach Start sortiert
      while (i < docSegs.length && docSegs[i].end <= p.start) i++;
      for (let j = i; j < docSegs.length && docSegs[j].start < p.end; j++) if (docSegs[j].end > p.start) arr.push(docSegs[j]);
      if (!arr.length) continue;
      const old = prev.get(p.index);
      m.set(p.index, old && old.length === arr.length && old.every((x, k) => x === arr[k]) ? old : arr);
    }
    prevByPara.current = m;
    return m;
  }, [paras, docSegs]);

  const selectedCodeId = selection?.kind === 'code' ? selection.id : null;
  const selectedSegmentId = selection?.kind === 'segment' ? selection.id : null;
  const visible = useMemo(() => {
    if (mode !== 'selected') return null;
    if (!selectedCodeId) return new Set<ID>();
    return new Set([selectedCodeId, ...getDescendantIds(project.codes, selectedCodeId, treeIndex(project.codes))]);
  }, [mode, selectedCodeId, project.codes]);

  const docPending = pending?.documentId === doc.id ? pending : null;

  /* ---------- Streifen-Layout messen ---------- */
  useLayoutEffect(() => {
    const root = textRef.current;
    const content = contentRef.current;
    if (!root || !content) return;
    const base = content.getBoundingClientRect().top;
    const { column, columns } = layoutStripes(docSegs);
    void columns;
    const out: StripePos[] = [];
    const locate = offsetLocator(root);
    for (const s of docSegs) {
      const a = locate(s.start);
      const b = locate(s.end, true);
      if (!a || !b) continue;
      const r = document.createRange();
      try {
        r.setStart(a.node, a.offset);
        r.setEnd(b.node, b.offset);
      } catch {
        continue;
      }
      const rects = r.getClientRects();
      if (!rects.length) continue;
      out.push({
        seg: s,
        top: rects[0].top - base,
        bottom: rects[rects.length - 1].bottom - base,
        col: column.get(s.id) ?? 0,
        labelTop: 0,
      });
    }
    out.sort((x, y) => x.top - y.top || x.col - y.col);
    let lastBottom = -Infinity;
    for (const p of out) {
      p.labelTop = Math.max(p.top, lastBottom + 2);
      lastBottom = p.labelTop + 18;
    }
    setPositions(out);
  }, [docSegs, fontSize, layoutTick, showLabels, doc.text, showPdf]);

  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    let w = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== w) {
        w = el.clientWidth;
        setLayoutTick((t) => t + 1);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [showPdf]);

  useKeptScroll(scrollRef, `text:${doc.id}`, !showPdf);

  /* ---------- Zu Fundstelle scrollen ---------- */
  useEffect(() => {
    if (!focusTarget || focusTarget.documentId !== doc.id || !textRef.current || focusTarget.nonce === reachedFocus) return;
    reachedFocus = focusTarget.nonce;
    const loc = locateOffset(textRef.current, focusTarget.start);
    const el = loc?.node.nodeType === Node.TEXT_NODE ? loc.node.parentElement : (loc?.node as HTMLElement | undefined);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [focusTarget, doc.id, showPdf]);

  /* ---------- Dynamische Hervorhebung (Hover / Auswahl) ---------- */
  const dynamicCss = useMemo(() => {
    const rules: string[] = [];
    const add = (id: ID | null, strong: boolean) => {
      const s = id ? project.segments[id] : null;
      if (!s || s.documentId !== doc.id) return;
      const c = project.codes[s.codeId];
      if (!c) return;
      rules.push(
        `.doc-text .${segClass(id!)} { background-color: ${withAlpha(c.color, strong ? 0.42 : 0.34)} !important; ${
          strong ? `outline: 1px solid ${withAlpha(c.color, 0.7)};` : ''
        } }`,
      );
    };
    add(selectedSegmentId, true);
    add(hoverSegmentId, false);
    return rules.join('\n');
  }, [selectedSegmentId, hoverSegmentId, project.segments, project.codes, doc.id]);

  /* ---------- Markieren ---------- */
  /** `native`: mit dem Finger markiert – die Markierung des Systems bleibt stehen (siehe PendingSelection.native) */
  const captureSelection = useCallback(
    (native = false) => {
      const root = textRef.current;
      if (!root) return;
      const r = selectionToRange(root);
      if (!r) return;
      const content = contentRef.current!.getBoundingClientRect();
      setPending({
        documentId: doc.id,
        start: r.start,
        end: r.end,
        rect: { left: r.rect.left - content.left, right: r.rect.right - content.left, top: r.rect.top - content.top, bottom: r.rect.bottom - content.top },
        ...(native ? { native: true } : {}),
      });
    },
    [doc.id],
  );

  const setRange = useCallback(
    (start: number, end: number) => {
      const root = textRef.current;
      if (!root) return;
      const rect = selectRange(root, start, end);
      // Touch: Die Hervorhebung zeichnet der Browser (s. u.). Die eben gesetzte Markierung bliebe sonst
      // als zweite Farbe darüber stehen – ohne Anfasser, weil sie nicht vom Finger stammt.
      if (CAN_HIGHLIGHT && usingTouch()) window.getSelection()?.removeAllRanges();
      const content = contentRef.current!.getBoundingClientRect();
      setPending({
        documentId: doc.id,
        start,
        end,
        rect: rect
          ? { left: rect.left - content.left, right: rect.right - content.left, top: rect.top - content.top, bottom: rect.bottom - content.top }
          : undefined,
      });
    },
    [doc.id],
  );

  // Touch (Tablet, Handy): Markierungen entstehen ohne mouseup – über selectionchange erkennen
  useEffect(() => {
    let t: number | undefined;
    const inText = () => {
      const sel = window.getSelection();
      const root = textRef.current;
      return !!sel && !sel.isCollapsed && !!root && !!sel.anchorNode && root.contains(sel.anchorNode);
    };
    const onSel = () => {
      if (!usingTouch()) return;
      window.clearTimeout(t);
      const pend = useStore.getState().pending;
      const mine = pend?.documentId === doc.id ? pend : null;
      if (!inText()) {
        // Markierung des Systems aufgehoben (Tippen daneben, Suchfeld …): Die eigene Hervorhebung übernimmt
        if (mine?.native) setPending({ ...mine, native: false });
        return;
      }
      const r = selectionToRange(textRef.current!);
      // unverändert – etwa von der App selbst gesetzt
      if (r && mine && r.start === mine.start && r.end === mine.end) return;
      // Die Anfasser werden gezogen: Das Fenster geht aus dem Weg, bis der Finger ruht
      if (mine?.native) setPending(null);
      t = window.setTimeout(() => {
        if (inText()) captureSelection(true);
      }, 350);
    };
    document.addEventListener('selectionchange', onSel);
    return () => {
      document.removeEventListener('selectionchange', onSel);
      window.clearTimeout(t);
    };
  }, [captureSelection]);

  // Markierung von außen (z. B. Suchtreffer) sichtbar machen und Schnellcodier-Fenster positionieren
  useEffect(() => {
    if (docPending && !docPending.rect && textRef.current) setRange(docPending.start, docPending.end);
  }, [docPending, setRange]);

  const onMouseDown = (e: MouseEvent) => {
    const target = e.target as HTMLElement;
    const pnum = target.closest('.pnum') as HTMLElement | null;
    if (pnum) {
      e.preventDefault();
      const idx = Number(pnum.dataset.pindex);
      // markiert wird, was man codiert: ohne Sprecherkennung und Zeitmarken am Rand
      if (e.shiftKey && anchorPara.current !== null) {
        const a = Math.min(anchorPara.current, idx);
        const b = Math.max(anchorPara.current, idx);
        setRange(...codableSpan(doc, paras[a], paras[b]));
      } else {
        anchorPara.current = idx;
        if (paras[idx].end > paras[idx].start) setRange(...codableRange(doc, paras[idx]));
      }
    }
  };

  const onMouseUp = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest('.pnum, .quick-code')) return;
    const chip = (e.target as HTMLElement).closest('.tx.ts') as HTMLElement | null;
    if (chip && hasMedia && e.button === 0 && window.getSelection()?.isCollapsed) {
      seekMedia(doc.id, Number(chip.dataset.t), true);
      return;
    }
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      if (docPending && e.button === 0) setPending(null);
      // Touch kennt keinen Rechtsklick: Antippen einer codierten Stelle zeigt, was dort codiert ist
      else if (e.button === 0 && usingTouch() && !menuJustClosed()) codingsMenu(e.target as HTMLElement, e.clientX, e.clientY, true);
      return;
    }
    captureSelection(usingTouch());
  };

  /** Tastatur: Alt+↓/↑ wählt den nächsten/vorigen Absatz aus (Umschalt erweitert) → Schnellcodier-Fenster */
  const kbPara = useRef<number | null>(null);
  const onViewerKey = (e: React.KeyboardEvent) => {
    if (!e.altKey || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    if ((e.target as HTMLElement).closest('input, textarea, .quick-code')) return;
    e.preventDefault();
    const nonEmpty = paras.filter((p) => p.end > p.start);
    if (!nonEmpty.length) return;
    const cur = kbPara.current;
    let idx = cur === null ? (e.key === 'ArrowDown' ? 0 : nonEmpty.length - 1) : nonEmpty.findIndex((p) => p.index === cur) + (e.key === 'ArrowDown' ? 1 : -1);
    idx = Math.max(0, Math.min(nonEmpty.length - 1, idx));
    const target = nonEmpty[idx];
    const [ts, te] = codableRange(doc, target);
    if (e.shiftKey && docPending) {
      setRange(Math.min(docPending.start, ts), Math.max(docPending.end, te));
    } else {
      setRange(ts, te);
      anchorPara.current = target.index;
    }
    kbPara.current = target.index;
    document.querySelector(`.para[data-pstart="${target.start}"]`)?.scrollIntoView({ block: 'nearest' });
  };

  // Schließt sich das Schnellcodier-Fenster, geht der Fokus zurück in den Text – sonst liefen die nächsten Tasten ins Leere
  const hadPending = useRef(false);
  useEffect(() => {
    if (hadPending.current && !docPending && (!document.activeElement || document.activeElement === document.body)) scrollRef.current?.focus({ preventScroll: true });
    hadPending.current = !!docPending;
  }, [docPending]);

  /* ---------- Codierfortschritt ---------- */
  const me = getCoderIdentity().id;
  const done = useStore((s) => (s.project ? isDone(s.project, doc.id, me) : false));
  const cov = useMemo(() => coverage({ speakerRoles } as Project, doc, docSegs), [speakerRoles, doc, docSegs]);
  /** Ende der zuletzt angesprungenen oder markierten Stelle: von dort geht die Suche weiter */
  const lastPos = useRef<number | null>(null);
  if (docPending) lastPos.current = docPending.end;
  const gotoNextUncoded = useCallback(() => {
    const root = textRef.current;
    const scroller = scrollRef.current;
    if (!root || !scroller) return;
    // Startpunkt: hinter der aktuellen/letzten Stelle, falls sie noch im Bild ist – sonst der erste sichtbare Absatz
    const view = scroller.getBoundingClientRect();
    const visible = (el: Element | null | undefined) => {
      const r = el?.getBoundingClientRect();
      return !!r && r.bottom > view.top && r.top < view.bottom;
    };
    let from = 0;
    const last = lastPos.current;
    const lastPara = last === null ? undefined : [...paras].reverse().find((p) => p.start < last);
    if (lastPara && visible(root.querySelector(`.para[data-pstart="${lastPara.start}"]`))) from = last!;
    else {
      const first = Array.from(root.querySelectorAll<HTMLElement>('.para')).find((el) => el.getBoundingClientRect().bottom > view.top + 4);
      from = Number(first?.dataset.pstart ?? 0);
    }
    const next = nextUncoded({ speakerRoles } as Project, doc, docSegs, from);
    if (!next) {
      toast(tr("Alle Absätze dieses Dokuments sind codiert."), 'success');
      return;
    }
    if (next.wrapped) toast(tr("Ende erreicht – weiter am Anfang des Dokuments."), 'info');
    const [start, end] = codableRange(doc, next.paragraph);
    root.querySelector(`.para[data-pstart="${next.paragraph.start}"]`)?.scrollIntoView({ block: 'center' });
    setRange(start, end);
    anchorPara.current = next.paragraph.index;
    kbPara.current = next.paragraph.index;
    lastPos.current = end;
  }, [paras, doc, docSegs, speakerRoles, setRange]);
  // Alt+N von überall in der Codieransicht (auch aus dem Schnellcodier-Fenster): tippen, Enter, Alt+N …
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.code !== 'KeyN' || document.querySelector('.modal')) return;
      // nicht beim Schreiben in Memos, Kommentaren usw. (auf dem Mac ist ⌥N die Tottaste für ñ, ã …) –
      // nur das Suchfeld des Schnellcodier-Fensters gehört zum Codierfluss
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]') && !target.closest('.quick-code')) return;
      e.preventDefault();
      gotoNextUncoded();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [gotoNextUncoded]);

  const onKeyUp = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, .quick-code')) return;
    if (e.shiftKey && !e.altKey) captureSelection();
    if (e.key === 'Escape') {
      setPending(null);
      window.getSelection()?.removeAllRanges();
    }
  };

  const playItem = (offset: number): MenuItem[] =>
    hasMedia && marks.length
      ? [{ label: tr("Ab hier abspielen ({0})", [formatClock(timeAt(marks, offset))]), icon: <Play size={15} />, onClick: () => playFrom(offset) }, { divider: true }]
      : [];

  /**
   * Menü mit den Codierungen an der angeklickten Stelle (Rechtsklick, auf Touch: Antippen).
   * Liefert false, wenn kein Menü geöffnet wurde.
   */
  const codingsMenu = (target: HTMLElement, x: number, y: number, touch: boolean): boolean => {
    const p = useStore.getState().project!;
    const span = target.closest('.tx') as HTMLElement | null;
    if (!span) return false;
    const ids = Array.from(span.classList)
      .map(segIdOfClass)
      .filter((id): id is ID => !!id && !!p.segments[id]);
    const spanOffset = Number(span.dataset.s);
    if (!ids.length) {
      // nur per Rechtsklick – sonst erschiene das Menü bei jedem Fingertipp in ein Transkript
      const play = touch ? [] : playItem(spanOffset).slice(0, 1);
      if (play.length) openMenu({ x, y }, play);
      return play.length > 0;
    }
    const items: MenuItem[] = [...playItem(spanOffset), { header: tr("Codierungen an dieser Stelle") }];
    // Codieren mehrere Personen, steht die Person dabei – sonst sind gleiche Codes nicht zu unterscheiden
    const coderIds = new Set(ids.map((id) => p.segments[id].coderId ?? ''));
    const me = getCoderIdentity();
    const who = (id: ID) => (coderIds.size > 1 ? ` (${coderName(p, p.segments[id].coderId, me)})` : '');
    for (const id of ids) {
      const c = p.codes[p.segments[id].codeId];
      items.push({
        label: tr("{0} – auswählen", [`${c?.name}${who(id)}`]),
        icon: <span className="swatch" style={{ background: c?.color }} />,
        onClick: () => select({ kind: 'segment', id }, { open: true }),
      });
    }
    items.push({ divider: true });
    for (const id of ids) {
      const c = p.codes[p.segments[id].codeId];
      items.push({ label: tr("„{0}“ entfernen", [`${c?.name}${who(id)}`]), icon: <Trash2 size={15} />, danger: true, onClick: () => A.removeSegment(id) });
    }
    openMenu({ x, y }, items);
    return true;
  };

  const onContextMenu = (e: MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('.quick-code')) return;
    // Touch: Langes Drücken markiert Text und öffnet so das Schnellcodier-Fenster. Android meldet es
    // zusätzlich als Rechtsklick – ein zweites Menü läge über dem Fenster und höbe die Markierung auf.
    // Die Codierungen einer Stelle zeigt dort das Antippen (onMouseUp).
    if (usingTouch()) return;
    const st = useStore.getState();
    const p = st.project!;
    const pend = st.pending?.documentId === doc.id ? st.pending : null;
    if (pend) {
      e.preventDefault();
      const items: MenuItem[] = [
        ...playItem(pend.start),
        { header: tr("Markierung codieren") },
        ...st.recentCodeIds.slice(0, 6).map(
          (id) =>
            ({
              label: p.codes[id]?.name ?? '',
              icon: <span className="swatch" style={{ background: p.codes[id]?.color }} />,
              onClick: () => A.applyCode(id),
            }) as MenuItem,
        ),
        {
          label: tr("Mit Code … codieren"),
          icon: <Tags size={15} />,
          onClick: async () => {
            const id = await pickCode({ title: tr("Markierung codieren mit …"), confirmLabel: tr("Codieren") });
            if (id && id !== ROOT_CHOICE) A.applyCode(id, pend);
            setPending(null);
          },
        },
        // neue Codes nur, wenn das Kategoriensystem nicht von jemand anderem gesperrt ist
        ...(mayEditCodebook(p.codebookLock, getCoderIdentity().id)
          ? ([
              {
                label: tr("Neuer Code …"),
                icon: <Plus size={15} />,
                onClick: async () => {
                  const name = await promptDialog({ title: tr("Neuer Code"), label: tr("Name des neuen Codes (oberste Ebene)") });
                  if (name) {
                    setPending(pend);
                    A.createCodeAndApply(name, null);
                  }
                },
              },
              { label: tr("In-Vivo codieren"), icon: <Quote size={15} />, onClick: () => A.inVivoCode(null) },
            ] as MenuItem[])
          : []),
      ];
      openMenu({ x: e.clientX, y: e.clientY }, items);
      return;
    }
    if (codingsMenu(target, e.clientX, e.clientY, false)) e.preventDefault();
  };

  const onDragStart = (e: React.DragEvent) => {
    const st = useStore.getState();
    const pend = st.pending?.documentId === doc.id ? st.pending : null;
    if (!pend) return;
    e.dataTransfer.setData(SELECTION_MIME, JSON.stringify({ documentId: pend.documentId, start: pend.start, end: pend.end }));
    e.dataTransfer.effectAllowed = 'copy';
  };

  /* ---------- Navigation ---------- */
  const docs = allDocumentsOrdered(project);
  const idx = docs.findIndex((d) => d.id === doc.id);
  const stripeCols = useMemo(() => layoutStripes(docSegs).columns, [docSegs]);
  const words = useMemo(() => wordCount(maskedText(doc.text)), [doc.text]);
  const multipleCoders = useMemo(() => new Set(docSegs.map((x) => x.coderId ?? '')).size > 1, [docSegs]);
  const coderFilter = useStore((s) => s.coderFilter);

  // Touch: Die Markierung des Systems überlebt nur, solange der Text nicht umgebaut wird. Die eigene
  // Hervorhebung der Markierung zeichnet dort deshalb der Browser, statt den Absatz in <span> zu zerlegen.
  const paintPending = CAN_HIGHLIGHT && usingTouch();
  useEffect(() => {
    if (!CAN_HIGHLIGHT) return;
    const root = textRef.current;
    const range = paintPending && docPending && !docPending.native && root ? rangeFor(root, docPending.start, docPending.end) : null;
    if (range) CSS.highlights.set(PENDING_HIGHLIGHT, new Highlight(range));
    else CSS.highlights.delete(PENDING_HIGHLIGHT);
  });
  useEffect(() => () => void (CAN_HIGHLIGHT && CSS.highlights.delete(PENDING_HIGHLIGHT)), []);
  // Farbe ausgeschrieben: Ältere WebViews lösen var() in ::highlight() nicht auf
  const pendingCss = paintPending
    ? `::highlight(${PENDING_HIGHLIGHT}) { background-color: ${getComputedStyle(document.documentElement).getPropertyValue('--pending').trim() || 'rgba(61, 90, 128, 0.22)'}; }`
    : '';

  // Bildschirmtastatur auf, Gerät gedreht: Die Ansicht ändert ihre Höhe – Schnellcodier-Fenster neu einpassen.
  // Für die Markierung, die dabei offen war, gilt: Das Fenster gehört ganz ins Bild (s. u.).
  const pendingKey = (p: { documentId: ID; start: number; end: number } | null) => (p ? `${p.documentId}:${p.start}:${p.end}` : null);
  const resizedFor = useRef<string | null>(null);
  const [, refit] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const onResize = () => {
      resizedFor.current = pendingKey(useStore.getState().pending);
      refit();
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Schnellcodier-Fenster positionieren
  let qcTop = 0;
  let qcLeft = 0;
  let qcAbove = false;
  let qcMaxHeight: number | undefined;
  if (docPending?.rect && contentRef.current && scrollRef.current) {
    const w = textRef.current?.clientWidth ?? 600;
    qcLeft = Math.max(8, Math.min(docPending.rect.left, w - 330));
    // Nach oben aufklappen, wenn unterhalb der Markierung zu wenig Platz ist
    const contentTop = contentRef.current.getBoundingClientRect().top;
    const view = scrollRef.current.getBoundingClientRect();
    // Touch: Abstand für die Anfasser (unter der Markierung) und die Leiste „Kopieren …“ des Systems (darüber)
    const touch = usingTouch();
    const gapBelow = touch ? QC_GAP_TOUCH_BELOW : QC_GAP;
    const gapAbove = touch ? QC_GAP_TOUCH_ABOVE : QC_GAP;
    const spaceBelow = view.bottom - (contentTop + docPending.rect.bottom);
    const spaceAbove = contentTop + docPending.rect.top - view.top;
    qcAbove = spaceBelow < 380 && spaceAbove > spaceBelow;
    qcTop = qcAbove ? docPending.rect.top - gapAbove : docPending.rect.bottom + gapBelow;
    // Kleine Bildschirme: Das Fenster kürzt seine Liste, statt aus dem Bild zu ragen …
    qcMaxHeight = (qcAbove ? spaceAbove - gapAbove : spaceBelow - gapBelow) - QC_GAP;
    // Die Bildschirmtastatur hat die Markierung verdeckt: Das Fenster, in das gerade getippt wird, muss sichtbar bleiben.
    // (Wer die Markierung selbst aus dem Bild schiebt, nimmt das Fenster wie bisher mit.)
    const hidden = resizedFor.current === pendingKey(docPending) && (spaceAbove > view.height || spaceBelow > view.height);
    if (qcMaxHeight < QC_MIN_HEIGHT || hidden) {
      // … und passt es weder über noch unter die Markierung (Handy, lange Markierung), steht es am unteren Bildrand
      qcAbove = true;
      qcTop = view.bottom - contentTop - QC_GAP;
      qcMaxHeight = view.height - 2 * QC_GAP;
    }
  }

  const setMode = (m: HighlightMode) => setGlobalPref('highlightMode', m);

  return (
    <div className="viewer">
      <div className="view-toolbar">
        <div className="toolbar-title">
          <button className="icon-btn" disabled={idx <= 0} onClick={() => openDocument(docs[idx - 1].id)} title={tr("Vorheriges Dokument")}>
            <ChevronLeft size={16} />
          </button>
          <div>
            <h2 title={doc.name}>{doc.name}</h2>
            <span className="muted small">
              {tn('{0} Absatz', '{0} Absätze', paras.length)} · {tn('{1} Wort', '{1} Wörter', words, [words.toLocaleString(locale())])} ·{' '}
              {tn('{0} Codierung', '{0} Codierungen', docSegs.length)}
              {cov.total > 0 && (
                <span className="doc-coverage" title={tr("{0} von {1} zu codierenden Absätzen tragen mindestens eine Codierung (Interviewer-Beiträge zählen nicht mit).", [cov.coded, cov.total])}>
                  {' · '}
                  {tr('{0} % codiert', [cov.percent])}
                </span>
              )}
            </span>
          </div>
          <button
            className="icon-btn"
            disabled={idx < 0 || idx >= docs.length - 1}
            onClick={() => openDocument(docs[idx + 1].id)}
            title={tr("Nächstes Dokument")}
          >
            <ChevronRight size={16} />
          </button>
        </div>
        <div className="toolbar-group">
          {doc.original && (
            <div className="segmented" role="group" aria-label={tr("Ansicht")}>
              <button className={!showPdf ? 'active' : ''} onClick={() => setPdfMode(false)} title={tr("Text mit Codierstreifen")}>
                {tr("Text")}
              </button>
              <button className={showPdf ? 'active' : ''} onClick={() => setPdfMode(true)} title={tr("Original-PDF im Seitenlayout")}>
                {tr("PDF")}
              </button>
            </div>
          )}
          <div className="segmented" role="group" aria-label={tr("Hervorhebung")}>
            <button className={mode === 'all' ? 'active' : ''} onClick={() => setMode('all')} title={tr("Alle Codierungen farbig hinterlegen")}>
              <Highlighter size={14} />
            </button>
            <button
              className={mode === 'selected' ? 'active' : ''}
              onClick={() => setMode('selected')}
              title={tr("Nur den ausgewählten Code (inkl. Subcodes) hervorheben")}
            >
              <Target size={14} />
            </button>
            <button className={mode === 'none' ? 'active' : ''} onClick={() => setMode('none')} title={tr("Keine Hervorhebung (nur Codierstreifen)")}>
              <EyeOff size={14} />
            </button>
          </div>
          <button
            className={`icon-btn ${showLabels ? 'toggled' : ''}`}
            onClick={() => {
              setShowLabels(!showLabels);
              saveUiPref('global', 'stripeLabels', !showLabels);
            }}
            title={tr("Codenamen an den Codierstreifen anzeigen")}
          >
            <Tags size={16} />
          </button>
          <button
            className={`icon-btn ${quickEnabled ? 'toggled' : ''}`}
            onClick={() => {
              setQuickEnabled(!quickEnabled);
              saveUiPref('global', 'quickCode', !quickEnabled);
            }}
            title={tr("Schnellcodier-Fenster beim Markieren öffnen")}
          >
            <Zap size={16} />
          </button>
          <span className="sep" />
          <button className="icon-btn" onClick={() => setGlobalPref('fontSize', Math.max(11, fontSize - 1))} title={tr("Schrift verkleinern")}>
            <Minus size={16} />
          </button>
          <button className="icon-btn" onClick={() => setGlobalPref('fontSize', Math.min(24, fontSize + 1))} title={tr("Schrift vergrößern")}>
            <Plus size={16} />
          </button>
          <span className="sep" />
          <button
            className="icon-btn"
            onClick={gotoNextUncoded}
            disabled={showPdf}
            title={showPdf ? tr("Nächste uncodierte Stelle (nur in der Textansicht)") : tr("Nächste uncodierte Stelle markieren ({0}N)", [MOD_ALT])}
            aria-label={tr("Nächste uncodierte Stelle")}
          >
            <SkipForward size={16} />
          </button>
          <button
            className={`icon-btn ${done ? 'toggled done-toggle' : ''}`}
            onClick={() => A.toggleDocumentDone(doc.id)}
            aria-pressed={done}
            title={done ? tr("Von Ihnen als fertig codiert markiert – klicken, um es wieder zu öffnen") : tr("Als fertig codiert markieren")}
            aria-label={tr("Fertig codiert")}
          >
            <CircleCheck size={16} />
          </button>
          <span className="sep" />
          <button
            className={`icon-btn ${hasMedia ? 'toggled' : ''}`}
            onClick={(e) => openMediaMenu(e.currentTarget, doc)}
            title={tr("Audio und Video")}
            aria-label={tr("Audio und Video")}
          >
            <Headphones size={16} />
          </button>
          <button className="icon-btn" onClick={() => editDocumentText(doc.id)} title={tr("Text bearbeiten")}>
            <FileEdit size={16} />
          </button>
        </div>
      </div>
      {coderFilter && (
        <div className="filter-banner">
          <EyeOff size={14} />
          <span>
            {tr("Sichtbar sind nur Codierungen von")}{' '}
            <strong>{coderFilter.map((id) => coderName(project, id, getCoderIdentity())).join(', ')}</strong>
            {coderFilter.length === 1 && coderFilter[0] === getCoderIdentity().id ? tr(" – unabhängiges Codieren") : ''}
          </span>
          <button className="link small" onClick={() => setCoderFilter(null)}>
            {tr("Alle anzeigen")}
          </button>
        </div>
      )}
      {hasMedia && (
        <MediaBar
          doc={doc}
          extra={
            marks.length ? (
              <label className="check small" title={tr("Beim Abspielen den aktuellen Absatz hervorheben und mitscrollen")}>
                <input
                  type="checkbox"
                  checked={follow}
                  onChange={(e) => {
                    setFollow(e.target.checked);
                    saveUiPref('global', 'mediaFollow', e.target.checked);
                  }}
                />
                <span>{tr("Mitlaufen")}</span>
              </label>
            ) : (
              <span className="small muted">{tr("Keine Zeitmarken im Text")}</span>
            )
          }
        />
      )}
      {showPdf ? (
        <PdfView doc={doc} segs={docSegs} codes={project.codes} visible={visible} mode={mode} quickEnabled={quickEnabled} onShowText={() => setPdfMode(false)} />
      ) : (
        <div
          className="viewer-scroll"
          ref={scrollRef}
          tabIndex={0}
          aria-label={tr('Dokumenttext – Alt+Pfeiltasten wählen Absätze zum Codieren aus')}
          onKeyDown={onViewerKey}
          onKeyUp={onKeyUp}
        >
          <div className={`viewer-content ${dimInterviewer ? 'dim-interviewer' : ''} ${hasMedia ? 'media-doc' : ''}`} ref={contentRef} style={{ fontSize }}>
            <style>{dynamicCss}</style>
            {pendingCss && <style>{pendingCss}</style>}
            <div
              className="doc-text"
              ref={textRef}
              onMouseDown={onMouseDown}
              onMouseUp={onMouseUp}
              onContextMenu={onContextMenu}
              onDragStart={onDragStart}
            >
              {paras.map((p) => {
                const inPending = !paintPending && docPending && docPending.start < Math.max(p.end, p.start + 1) && docPending.end > p.start;
                return (
                  <ParagraphView
                    key={p.index}
                    para={p}
                    text={doc.text}
                    segs={segsByPara.get(p.index) ?? EMPTY}
                    codes={project.codes}
                    visible={visible}
                    mode={mode}
                    pStart={inPending ? Math.max(p.start, docPending.start) : -1}
                    pEnd={inPending ? Math.min(p.end, docPending.end) : -1}
                    interviewer={interviewerParas.has(p.index)}
                    marks={marksByPara.get(p.index)}
                    playing={follow && playingPara === p.index}
                  />
                );
              })}
            </div>
            <Stripes
              positions={positions}
              columns={stripeCols}
              codes={project.codes}
              showLabels={showLabels}
              selectedSegmentId={selectedSegmentId}
              coders={multipleCoders ? project.coders : null}
            />
            {docPending && quickEnabled && docPending.rect && <QuickCode top={qcTop} left={qcLeft} above={qcAbove} maxHeight={qcMaxHeight} onExpand={setRange} />}
          </div>
        </div>
      )}
    </div>
  );
}

const EMPTY: Segment[] = [];

export function openMediaMenu(el: HTMLElement, doc: QDocument) {
  const r = el.getBoundingClientRect();
  const items: MenuItem[] = [
    { header: tr("Audio und Video") },
    {
      label: doc.media ? tr("Andere Aufnahme verknüpfen …") : tr("Aufnahme verknüpfen …"),
      icon: <Link2 size={15} />,
      onClick: () => void linkMediaInteractive(doc.id),
    },
    { label: tr("Transkript einlesen (VTT, SRT, DOCX, TXT …) …"), icon: <ListVideo size={15} />, onClick: () => void importTranscriptInteractive(doc.id) },
    { label: tr("Transkribieren …"), icon: <Mic size={15} />, disabled: !doc.media, onClick: () => openTranscribe(doc.id) },
  ];
  if (doc.media)
    items.push(
      { divider: true },
      { label: tr("Aufnahme entfernen …"), icon: <FileAudio size={15} />, danger: true, onClick: () => void unlinkMediaInteractive(doc.id) },
    );
  openMenu({ x: r.left, y: r.bottom + 4 }, items);
}
