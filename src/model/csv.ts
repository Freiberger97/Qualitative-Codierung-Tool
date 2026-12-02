import { getLang } from '../i18n';

/**
 * CSV für Excel: UTF-8 mit BOM; Trennzeichen Semikolon (deutsches Excel) bzw.
 * Komma (englische Oberfläche).
 */
export const csvSep = () => (getLang() === 'en' ? ',' : ';');

/**
 * Zellen, die mit = + - @ (oder Tab/CR) beginnen, wertet Excel als Formel aus – auch in
 * Anführungszeichen. Interviewtexte, Kommentare und Codenamen stammen oft aus fremden
 * Dateien; `=HYPERLINK(…&B2)` könnte so beim Anklicken Nachbarzellen versenden, und ein
 * Absatz „- also …“ erschiene als #NAME?. Solche Texte erhalten ein Apostroph davor
 * (Formelschutz, CWE-1236). Reine Zahlen wie „-0,25“ bleiben Zahlen.
 */
const FORMULA_START = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^[+-]?\d+(?:[.,]\d+)*%?$/;

function csvCell(v: string | number, _sep: string): string {
  let s = String(v);
  if (typeof v === 'string' && FORMULA_START.test(s) && !PLAIN_NUMBER.test(s)) s = `'${s}`;
  // immer schützen, was in irgendeiner Fassung Trennzeichen sein kann – so bleibt die Datei in beiden Sprachen einlesbar
  return /[;,\t"\n\r']/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Formelschutz beim Wiedereinlesen entfernen (eigene Exporte, von Excel gespeicherte Dateien) */
const unprotect = (c: string) => (c.startsWith("'") && FORMULA_START.test(c.slice(1)) ? c.slice(1) : c);

export function toCsv(rows: (string | number)[][]): string {
  const sep = csvSep();
  return '\uFEFF' + rows.map((r) => r.map((c) => csvCell(c, sep)).join(sep)).join('\r\n');
}

/** Anzahl der möglichen Trennzeichen eines Datensatzes bis zum Zeilenende (außerhalb von Anführungszeichen) */
function separatorCounts(text: string, from: number): Record<string, number> {
  const n: Record<string, number> = { ';': 0, ',': 0, '\t': 0 };
  let quoted = false;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (ch === '\n' || ch === '\r') break;
    else if (ch in n) n[ch]++;
  }
  return n;
}

/** das häufigste von ; , Tab (bei Gleichstand Tab, dann Semikolon) */
function mostFrequent(n: Record<string, number>): string {
  if (n['\t'] >= n[';'] && n['\t'] >= n[','] && n['\t'] > 0) return '\t';
  return n[','] > n[';'] ? ',' : ';';
}

/**
 * Trennzeichen eines Datensatzes: das der Kopfzeile (`fileSep`), solange die Zeile es enthält.
 * Deutsches Excel trennt mit „;“ und lässt Kommas in Zellen ungeschützt – „Pflege, Teilzeit,
 * befristet“ darf deshalb nicht an den Kommas zerfallen. Nur eine Zeile ganz ohne dieses
 * Zeichen (von Hand geschriebene Listen mit gemischten Trennzeichen) wird für sich erkannt.
 */
function lineSeparator(text: string, from: number, fileSep: string | null): string {
  const n = separatorCounts(text, from);
  if (fileSep && n[fileSep] > 0) return fileSep;
  return n[';'] + n[','] + n['\t'] > 0 ? mostFrequent(n) : (fileSep ?? ';');
}

/**
 * CSV oder aus einer Tabellenkalkulation kopierte Zellen lesen. Das Trennzeichen
 * (Semikolon, Komma oder Tab) wird an der ersten Zeile erkannt (siehe lineSeparator);
 * Anführungszeichen schützen Trennzeichen und Zeilenumbrüche in Zellen. Leere Zeilen entfallen.
 */
export function parseCsv(text: string, separator?: string): string[][] {
  const t = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const fileSep = separator ?? mostFrequent(separatorCounts(t, 0));
  let sep = fileSep;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (quoted) {
      if (ch === '"' && t[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      if (!separator) sep = lineSeparator(t, i + 1, fileSep);
    } else cell += ch;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows.filter((r) => r.some((c) => c.trim())).map((r) => r.map(unprotect));
}
