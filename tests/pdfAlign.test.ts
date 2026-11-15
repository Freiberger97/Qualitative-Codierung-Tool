// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { alignPdf, type PdfTextItem } from '../src/model/pdfAlign';
import { itemsToLines, linesToText } from '../src/io/pdf';

/** Textstücke einer Seite: je Zeile ein Stück, mit Kopfzeile und Seitenzahl */
function pageItems(n: number, lines: string[]) {
  const rows = [`Interviewstudie Homeoffice`, ...lines, String(n)];
  return rows.map((str, k) => ({ str, transform: [11, 0, 0, 11, 72, 800 - k * 14], width: 440, height: 11, hasEOL: true, page: n }));
}

function build(pages: string[][]) {
  const items = pages.flatMap((lines, k) => pageItems(k + 1, lines));
  const lines = pages.flatMap((_, k) => itemsToLines(items.filter((i) => i.page === k + 1), k + 1));
  return { items, text: linesToText(lines) };
}

const PAGES = [
  ['I: Wie organisieren Sie Ihre Arbeits-', 'zeit im Homeoffice? Bitte erzählen Sie.', 'B: Ich fange früh an, meistens gegen sieben.'],
  ['I: Und wie geht es Frau Müller damit?', 'B: Frau Müller findet das gut, sagt sie.'],
  ['I: Was vermissen Sie?', 'B: Den Austausch in der Kaffeeküche.'],
];

describe('PDF-Zuordnung', () => {
  it('ordnet Text ohne Kopfzeilen und Seitenzahlen vollständig zu', () => {
    const { items, text } = build(PAGES);
    expect(text).toContain('Arbeitszeit im Homeoffice');
    expect(text).not.toContain('Interviewstudie');
    const a = alignPdf(items, text);
    expect(a.docCoverage).toBe(1);
    expect(a.coverage).toBeGreaterThan(0.65); // Kopfzeilen und Seitenzahlen fehlen im Text
  });

  it('übersetzt Textbereiche in PDF-Stellen – auch über eine Silbentrennung', () => {
    const { items, text } = build(PAGES);
    const a = alignPdf(items, text);
    const start = text.indexOf('Arbeitszeit');
    const pieces = a.toPdf(start, start + 'Arbeitszeit'.length);
    expect(pieces.map((p) => items[p.item].str.slice(p.from, p.to))).toEqual(['Arbeits', 'zeit']);
    const s2 = text.indexOf('Kaffeeküche');
    const [p2] = a.toPdf(s2, s2 + 11);
    expect(items[p2.item].page).toBe(3);
    expect(items[p2.item].str.slice(p2.from, p2.to)).toBe('Kaffeeküche');
  });

  it('übersetzt eine Markierung im PDF in den Textbereich', () => {
    const { items, text } = build(PAGES);
    const a = alignPdf(items, text);
    const k = items.findIndex((i) => i.str.startsWith('B: Frau Müller'));
    const r = a.toDoc(k, 3, k, items[k].str.length);
    expect(r && text.slice(r.start, r.end)).toBe('Frau Müller findet das gut, sagt sie.');
    // über zwei Zeilen mit Trennstrich
    const k1 = items.findIndex((i) => i.str.endsWith('Arbeits-'));
    const r2 = a.toDoc(k1, items[k1].str.indexOf('Arbeits'), k1 + 1, 4);
    expect(r2 && text.slice(r2.start, r2.end)).toBe('Arbeitszeit');
  });

  it('bleibt nach Bearbeitung und Anonymisierung brauchbar', () => {
    const { items, text } = build(PAGES);
    const edited = text.replace(/Frau Müller/g, '[Person A]').replace('Bitte erzählen Sie.', 'Bitte erzählen Sie ausführlich.');
    const a = alignPdf(items, edited);
    expect(a.docCoverage).toBeGreaterThan(0.8);
    const s = edited.indexOf('Kaffeeküche');
    const [p] = a.toPdf(s, s + 11);
    expect(items[p.item].str.slice(p.from, p.to)).toBe('Kaffeeküche');
    const k = items.findIndex((i) => i.str.startsWith('B: Frau Müller'));
    const r = a.toDoc(k, 0, k, items[k].str.length);
    expect(r && edited.slice(r.start, r.end)).toBe('B: [Person A] findet das gut, sagt sie.');
  });

  it('meldet geringe Übereinstimmung bei fremdem Text', () => {
    const { items } = build(PAGES);
    const a = alignPdf(items as PdfTextItem[], 'Ein völlig anderer Text ohne jeden Bezug. '.repeat(20));
    expect(a.docCoverage).toBeLessThan(0.3);
  });

  it('funktioniert mit einem echten PDF', async () => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const data = new Uint8Array(readFileSync(path.join(__dirname, 'fixtures', 'interview_f.pdf')));
    const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
    const items: PdfTextItem[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const c = await (await doc.getPage(n)).getTextContent();
      for (const it of c.items) if ('str' in it) items.push({ str: it.str });
    }
    const { pdfToText } = await import('../src/io/pdf');
    const { text } = await pdfToText(readFileSync(path.join(__dirname, 'fixtures', 'interview_f.pdf')).buffer as ArrayBuffer);
    const a = alignPdf(items, text);
    expect(a.docCoverage).toBeGreaterThan(0.99);
    await doc.destroy();
  });
});
