// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { itemsToLines, linesToText, type PdfLine } from '../src/io/pdf';

/** Hilfsfunktion: Zeilen einer Seite von oben nach unten, Zeilenabstand 14, Schrift 11. */
function page(n: number, rows: (string | [string, { x?: number; right?: number; gap?: number }])[]): PdfLine[] {
  let y = 800;
  return rows.map((r) => {
    const [text, o] = typeof r === 'string' ? [r, {}] : r;
    y -= o.gap ?? 14;
    return { text, x: o.x ?? 72, right: o.right ?? 520, y, height: 11, page: n };
  });
}

describe('PDF: Absätze aus Zeilen', () => {
  it('fügt umbrochene Zeilen zusammen und löst Silbentrennung auf', () => {
    const text = linesToText(
      page(1, [
        'Das ist ein längerer Absatz, der über mehrere Zeilen läuft und eine Arbeits-',
        'zeitregelung erwähnt, außerdem den Online-',
        ['Status im Team.', { right: 200 }],
        ['Neuer Absatz nach größerem Abstand.', { gap: 26, right: 300 }],
      ]),
    );
    expect(text.split('\n')).toEqual([
      'Das ist ein längerer Absatz, der über mehrere Zeilen läuft und eine Arbeitszeitregelung erwähnt, außerdem den Online-Status im Team.',
      'Neuer Absatz nach größerem Abstand.',
    ]);
  });

  it('erkennt Sprecherwechsel und f4-Zeitmarken als Absatzgrenzen', () => {
    const text = linesToText(
      page(1, [
        'I: Wie sieht ein typischer Tag bei Ihnen aus? #00:00:12-3#',
        'B: Also, ich fange meistens gegen halb acht an, nachdem die Kinder in der',
        'Schule sind. #00:00:20-1#',
        'Interviewerin: Und danach?',
        'B1: Dann kommen die Mails.',
      ]),
    );
    expect(text.split('\n')).toEqual([
      'I: Wie sieht ein typischer Tag bei Ihnen aus? #00:00:12-3#',
      'B: Also, ich fange meistens gegen halb acht an, nachdem die Kinder in der Schule sind. #00:00:20-1#',
      'Interviewerin: Und danach?',
      'B1: Dann kommen die Mails.',
    ]);
  });

  it('kurze Zeile am Satzende und Einzug beginnen einen neuen Absatz', () => {
    const text = linesToText(
      page(1, [
        'Erster Absatz mit einer vollen Zeile Text, die bis zum Rand geht und weiter',
        ['geht bis hier.', { right: 180 }],
        'Zweiter Absatz ohne zusätzlichen Abstand, wieder mit einer vollen Zeile und',
        'endet am Rand mit einem Punkt.',
        ['Dritter Absatz mit Einzug in der ersten Zeile.', { x: 90 }],
      ]),
    );
    expect(text.split('\n')).toHaveLength(3);
  });

  it('entfernt Seitenzahlen und wiederkehrende Kopfzeilen, Absätze laufen über Seitenwechsel', () => {
    const lines = [1, 2, 3].flatMap((n) =>
      page(n, [
        'Projekt Homeoffice – Transkript',
        n === 2 ? 'fortgesetzter Satz auf der neuen Seite, der weitergeht und noch weiter' : `Absatz auf Seite ${n} mit vollem Text bis zum Rand und darüber hinaus`,
        n === 1 ? 'und dieser Satz läuft auf die nächste Seite über und' : [`endet hier.`, { right: 200 }],
        [`${n}`, { x: 300, right: 306, gap: 40 }],
      ]),
    );
    const paras = linesToText(lines).split('\n');
    expect(paras.some((p) => /Transkript/.test(p))).toBe(false);
    expect(paras.some((p) => /^\d+$/.test(p))).toBe(false);
    expect(paras[0]).toBe(
      'Absatz auf Seite 1 mit vollem Text bis zum Rand und darüber hinaus und dieser Satz läuft auf die nächste Seite über und fortgesetzter Satz auf der neuen Seite, der weitergeht und noch weiter endet hier.',
    );
    expect(paras).toHaveLength(2);
  });

  it('setzt Textstücke einer Zeile mit Leerzeichen zusammen', () => {
    const item = (str: string, x: number, y: number, width: number, hasEOL = false) => ({ str, transform: [11, 0, 0, 11, x, y], width, height: 11, hasEOL });
    const lines = itemsToLines(
      [item('Hallo', 72, 700, 28), item('Welt', 104, 700, 24, true), item('zweite', 72, 686, 30), item('Zeile', 102, 686, 25)],
      1,
    );
    expect(lines.map((l) => l.text)).toEqual(['Hallo Welt', 'zweiteZeile']);
    expect(lines[0].right).toBe(128);
  });
});

describe('PDF: echte Datei (pdf.js)', () => {
  it('liest ein mehrseitiges Transkript als Absätze ein', async () => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const data = new Uint8Array(readFileSync(path.resolve('tests', 'fixtures', 'interview_f.pdf')));
    const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
    const lines: PdfLine[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const content = await (await doc.getPage(n)).getTextContent();
      lines.push(...itemsToLines(content.items as never[], n));
    }
    expect(doc.numPages).toBeGreaterThanOrEqual(3);
    const paras = linesToText(lines).split('\n');
    expect(paras[0]).toBe('I: Wie hat sich Ihre Arbeit seit dem Umzug ins Homeoffice verändert?');
    expect(paras.filter((p) => /^[IB]: /.test(p))).toHaveLength(paras.length);
    expect(paras).toHaveLength(9);
    expect(paras[1]).toContain('Arbeitszeitregelung nicht klar war.');
    expect(paras.join('\n')).toContain('Videokonferenzen am Morgen');
    expect(paras.join('\n')).not.toMatch(/Interview F|^\d+$/m);
    await doc.destroy();
  });
});
