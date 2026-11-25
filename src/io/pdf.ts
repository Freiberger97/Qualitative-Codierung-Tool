/**
 * PDF-Import: Text mit pdf.js (erst bei Bedarf geladen) zeilenweise auslesen
 * und daraus wieder Absätze bilden. PDF kennt keine Absätze, nur positionierte
 * Textstücke; die Absatzgrenzen werden aus Zeilenabständen, kurzen Zeilen am
 * Satzende, Sprecherkennungen (I:, B:, Name:) und Zeitmarken (f4) erschlossen.
 */

export interface PdfLine {
  text: string;
  /** linker Rand und rechtes Ende der Zeile (PDF-Einheiten) */
  x: number;
  right: number;
  /** Grundlinie; wächst nach oben */
  y: number;
  /** Schrifthöhe */
  height: number;
  page: number;
}

const SPEAKER = /^(?:[A-ZÄÖÜ][\p{L}\d.\- ]{0,24}|I\d*|B\d*)\s?:\s/u;
const TIMESTAMP_START = /^(?:#?\(?\[?\d{1,2}:\d{2}(?::\d{2})?(?:[.,-]\d+)?\]?\)?#?)\s/;
const TIMESTAMP_END = /#\d{1,2}:\d{2}:\d{2}(?:[-.]\d+)?#\s*$/;
const SENTENCE_END = /[.!?:…"“”»)\]]$/;
const PAGE_NUMBER = /^\s*(?:(?:Seite|Page|S\.)\s*)?[-–]?\s*\d{1,4}\s*[-–]?(?:\s*(?:von|of|\/)\s*\d{1,4})?\s*$/i;

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function quantile(values: number[], q: number): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * q))];
}

/** Entfernt Seitenzahlen und Kopf-/Fußzeilen, die sich auf vielen Seiten wiederholen. */
export function removePageFurniture(lines: PdfLine[]): PdfLine[] {
  const pages = new Map<number, PdfLine[]>();
  for (const l of lines) {
    const arr = pages.get(l.page) ?? [];
    arr.push(l);
    pages.set(l.page, arr);
  }
  const pageCount = pages.size;
  const norm = (t: string) => t.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();
  const edgeCounts = new Map<string, number>();
  if (pageCount >= 3) {
    for (const arr of pages.values()) {
      const edges = new Set([arr[0], arr[1], arr[arr.length - 1], arr[arr.length - 2]].filter(Boolean).map((l) => norm(l.text)));
      for (const e of edges) edgeCounts.set(e, (edgeCounts.get(e) ?? 0) + 1);
    }
  }
  const position = new Map<PdfLine, number>();
  for (const arr of pages.values()) arr.forEach((l, i) => position.set(l, i));
  return lines.filter((l) => {
    const pos = position.get(l)!;
    const atEdge = pos < 2 || pos >= pages.get(l.page)!.length - 2;
    if (atEdge && PAGE_NUMBER.test(l.text)) return false;
    if (atEdge && pageCount >= 3 && (edgeCounts.get(norm(l.text)) ?? 0) >= Math.max(3, pageCount * 0.6)) return false;
    return true;
  });
}

function joinLines(a: string, b: string): string {
  // Silbentrennung: "Arbeits-" + "zeit" → "Arbeitszeit"; "Online-" + "Status" bleibt "Online-Status"
  // Ergänzungsstrich: „Vor-“ + „und Nachteile“ → „Vor- und Nachteile“
  if (/\p{L}-$/u.test(a) && /^(?:und|oder|bzw\.?|sowie|bis|als|and|or)\s/u.test(b)) return `${a} ${b}`;
  if (/\p{L}-$/u.test(a) && /^\p{Ll}/u.test(b)) return a.slice(0, -1) + b;
  if (/\p{L}-$/u.test(a)) return a + b;
  if (/­$/.test(a)) return a.slice(0, -1) + b;
  return `${a} ${b}`;
}

/** Bildet aus PDF-Zeilen Absätze (ein Absatz je Zeile im Ergebnis). */
export function linesToText(input: PdfLine[]): string {
  const lines = removePageFurniture(input.map((l) => ({ ...l, text: l.text.replace(/\s+/g, ' ').trim() })).filter((l) => l.text));
  if (!lines.length) return '';

  // Kennzahlen je Seite: übliche Zeilenabstände, linker Rand, rechter Rand
  const stats = new Map<number, { gap: number; left: number; right: number }>();
  for (const page of new Set(lines.map((l) => l.page))) {
    const ls = lines.filter((l) => l.page === page);
    const gaps: number[] = [];
    for (let i = 1; i < ls.length; i++) {
      const g = ls[i - 1].y - ls[i].y;
      if (g > 0) gaps.push(g);
    }
    stats.set(page, { gap: median(gaps) || median(ls.map((l) => l.height)) * 1.2, left: quantile(ls.map((l) => l.x), 0.1), right: quantile(ls.map((l) => l.right), 0.9) });
  }

  const paragraphs: string[] = [];
  let cur = lines[0].text;
  for (let i = 1; i < lines.length; i++) {
    const prev = lines[i - 1];
    const line = lines[i];
    const st = stats.get(line.page)!;
    const pst = stats.get(prev.page)!;
    let breakHere = false;
    if (SPEAKER.test(line.text) || TIMESTAMP_START.test(line.text) || TIMESTAMP_END.test(prev.text)) breakHere = true;
    else if (line.page !== prev.page) {
      breakHere = SENTENCE_END.test(prev.text) && prev.right < pst.right - (pst.right - pst.left) * 0.15;
    } else {
      const gap = prev.y - line.y;
      if (gap > st.gap * 1.45 || gap < 0) breakHere = true;
      else if (SENTENCE_END.test(prev.text) && prev.right < st.right - (st.right - st.left) * 0.15) breakHere = true;
      else if (SENTENCE_END.test(prev.text) && line.x > st.left + line.height * 0.8) breakHere = true; // Einzug der ersten Zeile
    }
    if (breakHere) {
      paragraphs.push(cur);
      cur = line.text;
    } else cur = joinLines(cur, line.text);
  }
  paragraphs.push(cur);
  return paragraphs
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/* ------------------------------------------------------------------ */
/* pdf.js                                                              */
/* ------------------------------------------------------------------ */

interface TextItemLike {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL?: boolean;
}

/** Fügt die Textstücke einer Seite zu Zeilen zusammen. */
export function itemsToLines(items: TextItemLike[], page: number): PdfLine[] {
  const out: PdfLine[] = [];
  let cur: PdfLine | null = null;
  const flush = () => {
    if (cur && cur.text.trim()) out.push(cur);
    cur = null;
  };
  for (const it of items) {
    const x = it.transform[4];
    const y = it.transform[5];
    const h = Math.abs(it.height || it.transform[3] || 10);
    if (cur && Math.abs(cur.y - y) > Math.max(cur.height, h) * 0.5) flush();
    if (!cur) cur = { text: '', x, right: x, y, height: h, page };
    if (it.str) {
      const c: PdfLine = cur;
      const gap = x - c.right;
      if (c.text && gap > h * 0.15 && !/\s$/.test(c.text) && !/^\s/.test(it.str)) c.text += ' ';
      c.text += it.str;
      c.right = Math.max(c.right, x + it.width);
      c.x = Math.min(c.x, x);
      c.height = Math.max(c.height, h);
    }
    if (it.hasEOL) flush();
  }
  flush();
  return out;
}

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let pdfjsPromise: Promise<PdfJs> | null = null;

/** pdf.js erst bei Bedarf laden (einmalig) */
export function loadPdfJs(): Promise<PdfJs> {
  return (pdfjsPromise ??= (async () => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    return pdfjs;
  })());
}

export async function pdfToText(data: ArrayBuffer): Promise<{ text: string; pages: number }> {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data), isEvalSupported: false }).promise;
  try {
    const lines: PdfLine[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      lines.push(...itemsToLines(content.items.filter((i): i is TextItemLike & typeof i => 'str' in i) as TextItemLike[], n));
      page.cleanup();
    }
    return { text: linesToText(lines), pages: doc.numPages };
  } finally {
    await doc.destroy();
  }
}
