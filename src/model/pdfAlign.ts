/**
 * Zuordnung zwischen den Textstücken eines PDF (pdf.js) und dem Dokumenttext.
 *
 * Beim Import wird aus dem PDF Fließtext gebildet: Zeilen verbunden,
 * Silbentrennungen aufgelöst, Kopf-/Fußzeilen und Seitenzahlen entfernt.
 * Danach kann der Text noch bearbeitet oder anonymisiert worden sein. Statt
 * beim Import Positionen mitzuführen, werden beide Fassungen beim Anzeigen
 * zeichenweise abgeglichen – ohne Leerraum und Bindestriche, mit Wiederaufsetzen
 * nach Abweichungen. So lassen sich Markierungen im PDF in Textpositionen
 * übersetzen und umgekehrt.
 */

export interface PdfTextItem {
  str: string;
}

export interface PdfPiece {
  /** Index des Textstücks (über alle Seiten fortlaufend) */
  item: number;
  /** Zeichenbereich innerhalb des Textstücks */
  from: number;
  to: number;
}

export interface PdfAlignment {
  /** Textbereich zu einer Markierung im PDF (Positionen in Textstücken, Ende ausschließlich) */
  toDoc(aItem: number, aChar: number, bItem: number, bChar: number): { start: number; end: number } | null;
  /** Stellen im PDF zu einem Textbereich */
  toPdf(start: number, end: number): PdfPiece[];
  /** Anteil der PDF-Zeichen, die im Text wiedergefunden wurden (0–1) */
  coverage: number;
  /** Anteil der Textzeichen, die im PDF wiedergefunden wurden (0–1) */
  docCoverage: number;
}

const IGNORED = /[\s­\-‐-―]/;

function lowerBound(arr: Int32Array, n: number, value: number): number {
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function findInWindow(s: string, key: string, from: number, window: number): number {
  const idx = s.slice(from, from + window + key.length).indexOf(key);
  return idx < 0 ? -1 : from + idx;
}

export function alignPdf(items: readonly PdfTextItem[], docText: string): PdfAlignment {
  // normalisierte PDF-Zeichen mit Herkunft
  let pdfTotal = 0;
  for (const it of items) pdfTotal += it.str.length;
  const pItem = new Int32Array(pdfTotal);
  const pChar = new Int32Array(pdfTotal);
  const itemStart = new Int32Array(items.length + 1);
  const pParts: string[] = [];
  let P = 0;
  items.forEach((it, k) => {
    itemStart[k] = P;
    const s = it.str;
    for (let c = 0; c < s.length; c++) {
      const ch = s[c];
      if (IGNORED.test(ch)) continue;
      pItem[P] = k;
      pChar[P] = c;
      pParts.push(ch);
      P++;
    }
  });
  itemStart[items.length] = P;
  const pStr = pParts.join('');

  // normalisierter Dokumenttext
  const dOff = new Int32Array(docText.length);
  const dParts: string[] = [];
  let D = 0;
  for (let k = 0; k < docText.length; k++) {
    const ch = docText[k];
    if (IGNORED.test(ch)) continue;
    dOff[D++] = k;
    dParts.push(ch);
  }
  const dStr = dParts.join('');

  // gieriger Abgleich mit Wiederaufsetzen
  const pToD = new Int32Array(P).fill(-1);
  const dToP = new Int32Array(D).fill(-1);
  const K = 10;
  const W = 4000;
  let budget = 60_000_000; // Schutz bei völlig verschiedenen Texten
  let i = 0;
  let j = 0;
  let matched = 0;
  while (i < P && j < D && budget > 0) {
    if (pStr.charCodeAt(i) === dStr.charCodeAt(j)) {
      pToD[i] = j;
      dToP[j] = i;
      matched++;
      i++;
      j++;
      continue;
    }
    // erst mit langem Schlüssel weit suchen, dann mit kurzem in der Nähe (dicht folgende Ersetzungen)
    let skipP = Infinity;
    let skipD = Infinity;
    for (const [k, w] of [
      [K, W],
      [4, 48],
    ] as const) {
      const keyD = dStr.substr(j, k);
      const keyP = pStr.substr(i, k);
      const atP = keyD.length === k ? findInWindow(pStr, keyD, i, w) : -1;
      const atD = keyP.length === k ? findInWindow(dStr, keyP, j, w) : -1;
      budget -= 2 * w;
      if (atP >= 0) skipP = atP - i;
      if (atD >= 0) skipD = atD - j;
      if (skipP !== Infinity || skipD !== Infinity) break;
    }
    if (skipP !== Infinity && skipP <= skipD) i += skipP;
    else if (skipD !== Infinity) j += skipD;
    else {
      // ersetzt (z. B. anonymisiert): beide Seiten weiter
      i++;
      j++;
    }
  }

  const normOfItemPos = (item: number, char: number): number => {
    const s = items[item]?.str ?? '';
    let n = itemStart[Math.max(0, Math.min(items.length, item))];
    for (let c = 0; c < Math.min(char, s.length); c++) if (!IGNORED.test(s[c])) n++;
    return n;
  };

  return {
    coverage: P ? matched / P : 0,
    docCoverage: D ? matched / D : 0,
    toDoc(aItem, aChar, bItem, bChar) {
      let a = normOfItemPos(aItem, aChar);
      let b = normOfItemPos(bItem, bChar);
      if (b < a) [a, b] = [b, a];
      let first = -1;
      let last = -1;
      for (let k = a; k < b; k++)
        if (pToD[k] >= 0) {
          first = k;
          break;
        }
      for (let k = b - 1; k >= a; k--)
        if (pToD[k] >= 0) {
          last = k;
          break;
        }
      if (first < 0 || last < 0) return null;
      return { start: dOff[pToD[first]], end: dOff[pToD[last]] + 1 };
    },
    toPdf(start, end) {
      const ns = lowerBound(dOff, D, start);
      const ne = lowerBound(dOff, D, end);
      const out: PdfPiece[] = [];
      let cur: PdfPiece | null = null;
      for (let k = ns; k < ne; k++) {
        const p = dToP[k];
        if (p < 0) continue;
        const item = pItem[p];
        const c = pChar[p];
        if (cur && cur.item === item && c >= cur.from) cur.to = Math.max(cur.to, c + 1);
        else {
          cur = { item, from: c, to: c + 1 };
          out.push(cur);
        }
      }
      return out;
    },
  };
}
