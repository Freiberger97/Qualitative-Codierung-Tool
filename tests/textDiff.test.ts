import { describe, it, expect } from 'vitest';
import { diffHunks, mapPosition } from '../src/model/textDiff';
import { adjustSegmentsForEdit, makeSegment } from '../src/model/segments';
import type { Segment } from '../src/model/types';

/** wendet die Hunks auf den alten Text an – muss den neuen ergeben */
function apply(oldText: string, newText: string): string {
  let out = '';
  let pos = 0;
  for (const h of diffHunks(oldText, newText)) {
    out += oldText.slice(pos, h.oa) + newText.slice(h.na, h.nb);
    pos = h.ob;
  }
  return out + oldText.slice(pos);
}

// kleiner, wiederholbarer Zufallsgenerator
function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

describe('Textvergleich für Segmentpositionen', () => {
  it('findet mehrere getrennte Änderungen und grenzt sie zeichengenau ein', () => {
    const a = 'Erster Absatz mit Tipfehler.\nZweiter Absatz bleibt.\nDritter Absatz mit Feler.';
    const b = 'Erster Absatz mit Tippfehler.\nZweiter Absatz bleibt.\nDritter Absatz mit Fehler.';
    const h = diffHunks(a, b);
    expect(h).toHaveLength(2);
    expect(h.map((x) => [a.slice(x.oa, x.ob), b.slice(x.na, x.nb)])).toEqual([
      ['', 'p'],
      ['', 'h'],
    ]);
    expect(apply(a, b)).toBe(b);
  });

  it('behandelt eingefügte und gelöschte Absätze sowie Emojis', () => {
    const a = 'A eins\nB zwei\nC drei 😀😁 Ende';
    const b = 'A eins\nNeu dazwischen\nC drei 😁 Ende\nAngehängt';
    expect(apply(a, b)).toBe(b);
    for (const h of diffHunks(a, b)) {
      // nie mitten in einem Emoji schneiden
      for (const [t, p] of [[a, h.oa], [a, h.ob], [b, h.na], [b, h.nb]] as const) {
        const c = t.charCodeAt(p);
        expect(c >= 0xdc00 && c <= 0xdfff).toBe(false);
      }
    }
  });

  it('überträgt Positionen: Einfügung am Segmentanfang bleibt davor, am Ende außerhalb', () => {
    const a = 'Hallo Welt';
    const b = 'Hallo schöne Welt!';
    const h = diffHunks(a, b);
    const start = a.indexOf('Welt');
    expect(b.slice(mapPosition(h, start, false), mapPosition(h, start + 4, true))).toBe('Welt');
    expect(b.slice(mapPosition(h, 0, false), mapPosition(h, 5, true))).toBe('Hallo');
  });

  it('Zufallstest: Codierungen außerhalb der geänderten Stellen bleiben wortgleich', () => {
    const rand = rng(42);
    const words = ['ich', 'arbeite', 'gern', 'zu', 'Hause', 'aber', 'die', 'Kinder', 'stören', '😀', 'manchmal', 'sehr.', 'Büro', 'Team', 'fehlt', 'mir'];
    const pick = () => words[Math.floor(rand() * words.length)];
    const line = () => Array.from({ length: 3 + Math.floor(rand() * 9) }, pick).join(' ');
    let checked = 0;
    for (let round = 0; round < 300; round++) {
      const lines = Array.from({ length: 2 + Math.floor(rand() * 12) }, line);
      const oldText = lines.join('\n');
      // 1–4 Änderungen an verschiedenen Zeilen: Wort ersetzen, Zeile löschen oder einfügen
      const next = [...lines];
      const touched = new Set<number>();
      for (let k = 0; k < 1 + Math.floor(rand() * 4); k++) {
        const i = Math.floor(rand() * lines.length);
        if (touched.has(i)) continue;
        touched.add(i);
        const kind = rand();
        if (kind < 0.6) {
          const ws = lines[i].split(' ');
          ws[Math.floor(rand() * ws.length)] = 'GEÄNDERT';
          next[i] = ws.join(' ');
        } else if (kind < 0.8) next[i] = `${lines[i]}\nEINGEFÜGTE ZEILE`;
        else next[i] = '\u0000';
      }
      const newText = next.filter((l) => l !== '\u0000').join('\n');
      expect(apply(oldText, newText)).toBe(newText);
      // je unveränderter Zeile ein Segment über die ganze Zeile
      const segs: Record<string, Segment> = {};
      const expected = new Map<string, string>();
      let off = 0;
      lines.forEach((l, i) => {
        if (!touched.has(i) && l.length) {
          const s = makeSegment('d', `c${i}`, off, off + l.length);
          segs[s.id] = s;
          expected.set(s.id, l);
        }
        off += l.length + 1;
      });
      adjustSegmentsForEdit(segs, 'd', oldText, newText);
      for (const [id, text] of expected) {
        // gleichlautende Nachbarzeilen können den Vergleich mehrdeutig machen – der Wortlaut muss trotzdem stimmen
        expect(segs[id], `Runde ${round}`).toBeDefined();
        expect(newText.slice(segs[id].start, segs[id].end)).toBe(text);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it('bleibt bei sehr langen, stark geänderten Texten schnell', () => {
    const rand = rng(7);
    const mk = (n: number) => Array.from({ length: n }, (_, i) => `Absatz ${i} ${Math.floor(rand() * 1e9)} lorem ipsum dolor sit amet`);
    const a = mk(6000);
    const b = a.map((l, i) => (i % 3 === 0 ? `${l} geändert` : l));
    b.splice(1000, 50);
    const t0 = performance.now();
    expect(apply(a.join('\n'), b.join('\n'))).toBe(b.join('\n'));
    expect(performance.now() - t0).toBeLessThan(4000);
  });
});
