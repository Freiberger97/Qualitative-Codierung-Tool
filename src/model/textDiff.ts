/**
 * Unterschied zweier Textfassungen als Liste geänderter Bereiche („Hunks“).
 * Dient dazu, Segmentpositionen nach einer Textbearbeitung mitzuführen – auch
 * wenn an mehreren Stellen zugleich geändert wurde.
 *
 * Vorgehen: erst zeilenweise (Dokumente haben einen Absatz je Zeile), dann
 * innerhalb geänderter Zeilen wortweise, zuletzt zeichengenau eingrenzen.
 */

export interface Hunk {
  /** alter Bereich [oa, ob) wird durch den neuen Bereich [na, nb) ersetzt */
  oa: number;
  ob: number;
  na: number;
  nb: number;
}

/** bis zu dieser Größe (n × m) wird die längste gemeinsame Teilfolge exakt berechnet */
const DP_LIMIT = 4_000_000;

type Pair = [number, number];

/**
 * Gewicht eines Tokens beim Vergleich: Übereinstimmende Wörter zählen mehr als Satzzeichen und diese
 * mehr als Leerraum. Sonst behielte der Abgleich bei Gleichstand ein Leerzeichen und verlöre das Wort
 * daneben – eine Codierung rückte auf ein anderes Wort.
 */
const weightOf = (token: string) => (/^\s*$/.test(token) ? 1 : /[\p{L}\p{N}]/u.test(token) ? 16 : 4);

/** Gemeinsame Teilfolge mit dem größten Gewicht von a[a0,a1) und b[b0,b1) als Paare gleicher Elemente (aufsteigend). */
function lcsPairs(a: Int32Array, b: Int32Array, w: Uint8Array, a0: number, a1: number, b0: number, b1: number, out: Pair[]): void {
  while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) out.push([a0++, b0++]);
  const tail: Pair[] = [];
  while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) tail.push([--a1, --b1]);
  const n = a1 - a0;
  const m = b1 - b0;
  if (n > 0 && m > 0) {
    if (n * m <= DP_LIMIT) dpPairs(a, b, w, a0, n, b0, m, out);
    else anchorPairs(a, b, w, a0, a1, b0, b1, out);
  }
  for (let i = tail.length - 1; i >= 0; i--) out.push(tail[i]);
}

function dpPairs(a: Int32Array, b: Int32Array, weight: Uint8Array, a0: number, n: number, b0: number, m: number, out: Pair[]): void {
  // L[i][j] = größtes Gewicht einer gemeinsamen Teilfolge von a[i..] und b[j..]; höchstens 16 · min(n, m) ≤ 32 000
  const w = m + 1;
  const L = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      L[i * w + j] = a[a0 + i] === b[b0 + j] ? L[(i + 1) * w + j + 1] + weight[a[a0 + i]] : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[a0 + i] === b[b0 + j]) out.push([a0 + i++, b0 + j++]);
    else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i++;
    else j++;
  }
}

/** Sehr große Bereiche: an Elementen verankern, die auf beiden Seiten genau einmal vorkommen („Patience“-Verfahren). */
function anchorPairs(a: Int32Array, b: Int32Array, w: Uint8Array, a0: number, a1: number, b0: number, b1: number, out: Pair[]): void {
  const count = new Map<number, { na: number; nb: number; ia: number; ib: number }>();
  for (let i = a0; i < a1; i++) {
    const c = count.get(a[i]);
    if (c) c.na++;
    else count.set(a[i], { na: 1, nb: 0, ia: i, ib: -1 });
  }
  for (let j = b0; j < b1; j++) {
    const c = count.get(b[j]);
    if (c) {
      c.nb++;
      c.ib = j;
    }
  }
  const cand: Pair[] = [];
  for (const c of count.values()) if (c.na === 1 && c.nb === 1) cand.push([c.ia, c.ib]);
  if (!cand.length) return; // nichts Eindeutiges gemeinsam: als einen geänderten Bereich behandeln
  cand.sort((x, y) => x[0] - y[0]);
  // längste aufsteigende Teilfolge in b
  const tails: number[] = [];
  const prev = new Int32Array(cand.length).fill(-1);
  for (let k = 0; k < cand.length; k++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cand[tails[mid]][1] < cand[k][1]) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[k] = tails[lo - 1];
    tails[lo] = k;
  }
  const anchors: Pair[] = [];
  for (let k = tails[tails.length - 1]; k >= 0; k = prev[k]) anchors.push(cand[k]);
  anchors.reverse();
  let pa = a0;
  let pb = b0;
  for (const [ia, ib] of anchors) {
    lcsPairs(a, b, w, pa, ia, pb, ib, out);
    out.push([ia, ib]);
    pa = ia + 1;
    pb = ib + 1;
  }
  lcsPairs(a, b, w, pa, a1, pb, b1, out);
}

interface Tokens {
  ids: Int32Array;
  /** Anfangsposition je Token, dazu am Ende die Gesamtlänge */
  starts: Int32Array;
}

function tokenize(text: string, offset: number, pattern: RegExp, dict: Map<string, number>): Tokens {
  const ids: number[] = [];
  const starts: number[] = [];
  for (const m of text.matchAll(pattern)) {
    let id = dict.get(m[0]);
    if (id === undefined) dict.set(m[0], (id = dict.size));
    ids.push(id);
    starts.push(offset + m.index!);
  }
  starts.push(offset + text.length);
  return { ids: Int32Array.from(ids), starts: Int32Array.from(starts) };
}

/** Gewichte je Token-Nummer (die Nummern folgen der Reihenfolge im Wörterbuch) */
const weights = (dict: Map<string, number>) => Uint8Array.from(dict.keys(), weightOf);

/** Zeile samt Zeilenende; Wörter, Leerraum, einzelne sonstige Zeichen (ganze Codepunkte, daher nie halbe Emojis) */
const LINES = /[^\n]*\n|[^\n]+/g;
const WORDS = /[\p{L}\p{N}]+|\s+|[^\s\p{L}\p{N}]/gu;

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/** Geänderten Bereich zeichengenau eingrenzen, ohne Ersatzzeichenpaare (Emojis) zu zerschneiden */
function tighten(oldText: string, newText: string, h: Hunk): Hunk | null {
  let { oa, ob, na, nb } = h;
  while (oa < ob && na < nb && oldText.charCodeAt(oa) === newText.charCodeAt(na)) {
    oa++;
    na++;
  }
  if (oa > h.oa && isHigh(oldText.charCodeAt(oa - 1))) {
    oa--;
    na--;
  }
  while (ob > oa && nb > na && oldText.charCodeAt(ob - 1) === newText.charCodeAt(nb - 1)) {
    ob--;
    nb--;
  }
  if (ob < h.ob && isLow(oldText.charCodeAt(ob))) {
    ob++;
    nb++;
  }
  return oa === ob && na === nb ? null : { oa, ob, na, nb };
}

/** Bereiche zwischen den Paaren gleicher Token als Hunks sammeln */
function gaps(pairs: Pair[], a1: number, b1: number, each: (ia0: number, ia1: number, ib0: number, ib1: number) => void): void {
  let pa = 0;
  let pb = 0;
  for (const [ia, ib] of pairs) {
    if (ia > pa || ib > pb) each(pa, ia, pb, ib);
    pa = ia + 1;
    pb = ib + 1;
  }
  if (a1 > pa || b1 > pb) each(pa, a1, pb, b1);
}

export function diffHunks(oldText: string, newText: string): Hunk[] {
  if (oldText === newText) return [];
  const lineDict = new Map<string, number>();
  const la = tokenize(oldText, 0, LINES, lineDict);
  const lb = tokenize(newText, 0, LINES, lineDict);
  const linePairs: Pair[] = [];
  lcsPairs(la.ids, lb.ids, weights(lineDict), 0, la.ids.length, 0, lb.ids.length, linePairs);
  const hunks: Hunk[] = [];
  const push = (h: Hunk) => {
    const t = tighten(oldText, newText, h);
    if (t) hunks.push(t);
  };
  gaps(linePairs, la.ids.length, lb.ids.length, (i0, i1, k0, k1) => {
    const oa = la.starts[i0];
    const ob = la.starts[i1];
    const na = lb.starts[k0];
    const nb = lb.starts[k1];
    // innerhalb der geänderten Zeilen wortweise vergleichen
    const dict = new Map<string, number>();
    const wa = tokenize(oldText.slice(oa, ob), oa, WORDS, dict);
    const wb = tokenize(newText.slice(na, nb), na, WORDS, dict);
    const pairs: Pair[] = [];
    lcsPairs(wa.ids, wb.ids, weights(dict), 0, wa.ids.length, 0, wb.ids.length, pairs);
    gaps(pairs, wa.ids.length, wb.ids.length, (x0, x1, y0, y1) => push({ oa: wa.starts[x0], ob: wa.starts[x1], na: wb.starts[y0], nb: wb.starts[y1] }));
  });
  return hunks;
}

/**
 * Position aus dem alten in den neuen Text übertragen. Eine Einfügung direkt am
 * Segmentanfang bleibt vor dem Segment, eine am Segmentende gehört nicht hinein;
 * Positionen in einem ersetzten Bereich rücken an dessen Rand.
 */
export function mapPosition(hunks: readonly Hunk[], pos: number, isEnd: boolean): number {
  let delta = 0;
  for (const h of hunks) {
    if (isEnd ? pos <= h.oa : pos < h.oa) return pos + delta;
    if (pos >= h.ob) {
      delta += h.nb - h.na - (h.ob - h.oa);
      continue;
    }
    if (pos === h.oa) return h.na;
    return isEnd ? h.nb : h.na;
  }
  return pos + delta;
}

/**
 * Drei-Wege-Zusammenführung zweier Textfassungen mit gemeinsamem Ausgangstext.
 * Liefert `null`, wenn beide Seiten dieselbe Stelle unterschiedlich geändert
 * haben (dann muss eine Fassung gewählt werden). Das Ergebnis hängt nicht von
 * der Reihenfolge von `a` und `b` ab.
 */
export function merge3Text(base: string, a: string, b: string): string | null {
  if (a === b) return a;
  if (a === base) return b;
  if (b === base) return a;
  const ha = diffHunks(base, a);
  const hb = diffHunks(base, b);
  type Edit = { oa: number; ob: number; text: string };
  const edits: Edit[] = [];
  let i = 0;
  let j = 0;
  while (i < ha.length || j < hb.length) {
    const x = ha[i];
    const y = hb[j];
    if (x && y) {
      const tx = a.slice(x.na, x.nb);
      const ty = b.slice(y.na, y.nb);
      if (x.oa === y.oa && x.ob === y.ob && tx === ty) {
        // beide haben dasselbe geändert
        edits.push({ oa: x.oa, ob: x.ob, text: tx });
        i++;
        j++;
        continue;
      }
      // berühren oder überschneiden sich die Bereiche, ist die Reihenfolge nicht eindeutig
      if (x.oa <= y.ob && y.oa <= x.ob) return null;
    }
    if (x && (!y || x.oa < y.oa)) {
      edits.push({ oa: x.oa, ob: x.ob, text: a.slice(x.na, x.nb) });
      i++;
    } else {
      edits.push({ oa: y.oa, ob: y.ob, text: b.slice(y.na, y.nb) });
      j++;
    }
  }
  let out = '';
  let pos = 0;
  for (const e of edits) {
    out += base.slice(pos, e.oa) + e.text;
    pos = e.ob;
  }
  return out + base.slice(pos);
}
