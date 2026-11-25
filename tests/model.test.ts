import { produce } from 'immer';
import {
  buildIndex,
  getChildren,
  getPath,
  indent,
  moveCode,
  moveDown,
  moveUp,
  outdent,
  preorder,
  visibleRows,
  sortChildrenAlphabetically,
  moveCodes,
  topLevelSelection,
} from '../src/model/codeTree';
import { addCode, createEmptyProject, deleteCode, duplicateCode, importOutline, mergeCodes, sanitizeProject } from '../src/model/projectOps';
import { addSegment, expandToSentence, layoutStripes, paragraphLabel, splitParagraphs, trimRange } from '../src/model/segments';
import { parseOutline, toOutlineText } from '../src/model/outline';
import { codeDocumentMatrix, codeFrequencies, cooccurrenceMatrix } from '../src/model/stats';
import { searchDocuments } from '../src/model/search';
import { createSampleProject } from '../src/model/sample';
import type { Project } from '../src/model/types';

function names(p: Project, parentId: string | null) {
  return getChildren(p.codes, parentId).map((c) => c.name);
}

function base() {
  const p = createEmptyProject('Test');
  const a = addCode(p, { name: 'A' });
  const b = addCode(p, { name: 'B' });
  const c = addCode(p, { name: 'C' });
  return { p, a: a.id, b: b.id, c: c.id };
}

describe('Codebaum', () => {
  it('legt Codes in Reihenfolge an und vererbt die Farbe an Subcodes', () => {
    const { p, a } = base();
    const sub = addCode(p, { name: 'A1', parentId: a });
    expect(names(p, null)).toEqual(['A', 'B', 'C']);
    expect(sub.color).toBe(p.codes[a].color);
    expect(new Set(getChildren(p.codes, null).map((c) => c.color)).size).toBe(3);
  });

  it('rückt ein und aus (Tab / Shift+Tab)', () => {
    const { p, a, b, c } = base();
    expect(indent(p.codes, b)).toBe(a);
    expect(names(p, null)).toEqual(['A', 'C']);
    expect(names(p, a)).toEqual(['B']);
    expect(indent(p.codes, c)).toBe(a);
    expect(names(p, a)).toEqual(['B', 'C']);
    expect(indent(p.codes, a)).toBeNull(); // erstes Element kann nicht eingerückt werden
    expect(outdent(p.codes, b)).toBe(true);
    expect(names(p, null)).toEqual(['A', 'B']);
    expect(names(p, a)).toEqual(['C']);
  });

  it('verschiebt nach oben/unten und verhindert Zyklen', () => {
    const { p, a, b, c } = base();
    expect(moveUp(p.codes, a)).toBe(false);
    expect(moveDown(p.codes, a)).toBe(true);
    expect(names(p, null)).toEqual(['B', 'A', 'C']);
    moveCode(p.codes, c, a, 0);
    expect(moveCode(p.codes, a, c)).toBe(false);
    expect(getPath(p.codes, c)).toBe('A › C');
    expect(moveCode(p.codes, b, a, 0)).toBe(true);
    expect(names(p, a)).toEqual(['B', 'C']);
    expect(getChildren(p.codes, a).map((x) => x.order)).toEqual([0, 1]);
  });

  it('nummeriert hierarchisch und filtert mit Vorfahren', () => {
    const { p, a, b } = base();
    const a1 = addCode(p, { name: 'Unterpunkt', parentId: a });
    addCode(p, { name: 'Tief', parentId: a1.id });
    const rows = preorder(p.codes);
    expect(rows.map((r) => `${r.number} ${r.code.name}`)).toEqual(['1 A', '1.1 Unterpunkt', '1.1.1 Tief', '2 B', '3 C']);
    const filtered = visibleRows(p.codes, new Set(), 'tief');
    expect(filtered.map((r) => r.code.name)).toEqual(['A', 'Unterpunkt', 'Tief']);
    const collapsed = visibleRows(p.codes, new Set([a]));
    expect(collapsed.map((r) => r.code.name)).toEqual(['A', 'B', 'C']);
    expect(b).toBeTruthy();
  });

  it('löscht Codes mit oder ohne Subcodes', () => {
    const { p, a } = base();
    const a1 = addCode(p, { name: 'A1', parentId: a });
    addCode(p, { name: 'A2', parentId: a });
    const doc = { id: 'd', name: 'd', text: 'Hallo Welt', groupId: null, order: 0, memo: '', variables: {}, createdAt: '', updatedAt: '' };
    p.documents.d = doc;
    addSegment(p.segments, 'd', a1.id, 0, 5);
    const q = produce(p, (draft) => {
      deleteCode(draft, a, true);
    });
    expect(names(q, null)).toEqual(['A1', 'A2', 'B', 'C']);
    expect(Object.keys(q.segments)).toHaveLength(1);
    const r = produce(p, (draft) => {
      deleteCode(draft, a, false);
    });
    expect(names(r, null)).toEqual(['B', 'C']);
    expect(Object.keys(r.segments)).toHaveLength(0);
  });

  it('führt Codes zusammen und dupliziert Teilbäume', () => {
    const { p, a, b } = base();
    const a1 = addCode(p, { name: 'A1', parentId: a });
    p.documents.d = { id: 'd', name: 'd', text: 'Hallo Welt, wie geht es', groupId: null, order: 0, memo: '', variables: {}, createdAt: '', updatedAt: '' };
    addSegment(p.segments, 'd', a, 0, 5);
    addSegment(p.segments, 'd', b, 3, 10);
    p.codes[a].memo = 'Memo A';
    const q = produce(p, (draft) => {
      const res = mergeCodes(draft, a, b);
      expect(res.ok).toBe(true);
    });
    expect(q.codes[a]).toBeUndefined();
    expect(names(q, b)).toEqual(['A1']);
    const segs = Object.values(q.segments);
    expect(segs).toHaveLength(1); // überlappende Segmente wurden vereinigt
    expect([segs[0].start, segs[0].end]).toEqual([0, 10]);
    expect(q.codes[b].memo).toContain('Memo A');

    const bad = produce(p, (draft) => {
      const res = mergeCodes(draft, a, a1.id);
      expect(res.ok).toBe(false);
    });
    expect(bad.codes[a]).toBeDefined();

    const d = produce(p, (draft) => {
      duplicateCode(draft, a, true);
    });
    expect(names(d, null)).toEqual(['A', 'A (Kopie)', 'B', 'C']);
    const copy = getChildren(d.codes, null)[1];
    expect(names(d, copy.id)).toEqual(['A1']);
  });

  it('sortiert alphabetisch (natürlich)', () => {
    const p = createEmptyProject('x');
    for (const n of ['Code 10', 'code 2', 'Ärger', 'Abc']) addCode(p, { name: n });
    sortChildrenAlphabetically(p.codes, null);
    expect(names(p, null)).toEqual(['Abc', 'Ärger', 'code 2', 'Code 10']);
  });
});

describe('Mehrfachauswahl im Codebaum', () => {
  it('reduziert die Auswahl auf die obersten Codes in Baumreihenfolge', () => {
    const { p, a, b, c } = base();
    const a1 = addCode(p, { name: 'A1', parentId: a }).id;
    expect(topLevelSelection(p.codes, [c, a1, a, 'gibt-es-nicht'])).toEqual([a, c]);
    expect(topLevelSelection(p.codes, [a1, b])).toEqual([a1, b]);
  });

  it('verschiebt mehrere Codes gemeinsam und behält ihre Reihenfolge', () => {
    const { p, a, b, c } = base();
    const d = addCode(p, { name: 'D' }).id;
    const b1 = addCode(p, { name: 'B1', parentId: b }).id;
    // B und D (mit Subcode) unter A
    expect(moveCodes(p.codes, [d, b, b1], a)).toBe(true);
    expect(names(p, null)).toEqual(['A', 'C']);
    expect(names(p, a)).toEqual(['B', 'D']);
    expect(names(p, b)).toEqual(['B1']);
    // vor C auf oberster Ebene einfügen: Index bezieht sich auf Geschwister ohne die verschobenen Codes
    expect(moveCodes(p.codes, [b, d], null, 1)).toBe(true);
    expect(names(p, null)).toEqual(['A', 'B', 'D', 'C']);
    expect(getChildren(p.codes, null).map((x) => x.order)).toEqual([0, 1, 2, 3]);
    // Umsortieren innerhalb derselben Ebene: A und C an den Anfang, B und D dahinter
    expect(moveCodes(p.codes, [c, a], null, 0)).toBe(true);
    expect(names(p, null)).toEqual(['A', 'C', 'B', 'D']);
  });

  it('verhindert Zyklen', () => {
    const { p, a, b } = base();
    const a1 = addCode(p, { name: 'A1', parentId: a }).id;
    const before = structuredClone(p.codes);
    expect(moveCodes(p.codes, [a, b], a1)).toBe(false);
    expect(moveCodes(p.codes, [a, b], a)).toBe(false);
    expect(p.codes).toEqual(before);
  });
});

describe('Segmente', () => {
  it('vereinigt überlappende Segmente desselben Codes', () => {
    const segs = {};
    const id1 = addSegment(segs, 'd', 'c', 0, 10);
    const id2 = addSegment(segs, 'd', 'c', 5, 20);
    expect(id1).toBe(id2);
    expect(Object.values(segs)).toHaveLength(1);
    addSegment(segs, 'd', 'c2', 5, 20);
    addSegment(segs, 'd', 'c', 30, 40);
    expect(Object.values(segs)).toHaveLength(3);
  });

  it('berechnet Absätze und Quellenangaben', () => {
    const text = 'Erste Zeile\nZweite Zeile\r\nDritte';
    const paras = splitParagraphs(text);
    expect(paras.map((p) => text.slice(p.start, p.end))).toEqual(['Erste Zeile', 'Zweite Zeile', 'Dritte']);
    expect(paragraphLabel(paras, 0, 5)).toBe('Abs. 1');
    expect(paragraphLabel(paras, 3, text.length)).toBe('Abs. 1–3');
  });

  it('trimmt und erweitert Auswahlen', () => {
    const text = 'Satz eins. Satz zwei ist länger! Drei?';
    expect(trimRange(text, 10, 16)).toEqual([11, 15]);
    const [s, e] = expandToSentence(text, 16, 20);
    expect(text.slice(s, e)).toBe('Satz zwei ist länger!');
  });

  it('verteilt überlappende Segmente auf Streifen-Spalten', () => {
    const mk = (id: string, start: number, end: number) => ({ id, documentId: 'd', codeId: 'c', start, end, comment: '', createdAt: '' });
    const layout = layoutStripes([mk('a', 0, 10), mk('b', 5, 15), mk('c', 12, 20), mk('d', 16, 18)]);
    expect(layout.column.get('a')).toBe(0);
    expect(layout.column.get('b')).toBe(1);
    expect(layout.column.get('c')).toBe(0);
    expect(layout.column.get('d')).toBe(1);
    expect(layout.columns).toBe(2);
  });
});

describe('Gliederung', () => {
  it('parst eingerückte Listen, Markdown und Nummerierungen', () => {
    const tree = parseOutline(`
# Arbeit
- Arbeitszeit :: Dauer und Lage
    - Überstunden
  - Pausen
- Ort
## Unterbereich
Kontakte
1.2 Nummeriert
`);
    expect(tree).toHaveLength(1);
    const arbeit = tree[0];
    expect(arbeit.name).toBe('Arbeit');
    expect(arbeit.children.map((c) => c.name)).toEqual(['Arbeitszeit', 'Ort', 'Unterbereich']);
    expect(arbeit.children[0].description).toBe('Dauer und Lage');
    expect(arbeit.children[0].children.map((c) => c.name)).toEqual(['Überstunden', 'Pausen']);
    expect(arbeit.children[2].children.map((c) => c.name)).toEqual(['Kontakte']);
    // "1.2" wird als zweite Ebene interpretiert
    expect(arbeit.children[2].children[0].children.map((c) => c.name)).toEqual(['Nummeriert']);
  });

  it('erkennt Tabs und optional Doppelpunkt-Definitionen', () => {
    const tree = parseOutline('A: Def A\n\tB\n\t\tC\nD', { colonAsDescription: true });
    expect(tree.map((n) => n.name)).toEqual(['A', 'D']);
    expect(tree[0].description).toBe('Def A');
    expect(tree[0].children[0].children[0].name).toBe('C');
    expect(toOutlineText(tree)).toBe('A\n  B\n    C\nD');
  });

  it('importiert Gliederungen ohne Duplikate', () => {
    const p = createEmptyProject('x');
    const r1 = importOutline(p, parseOutline('A\n  B\n  C'), null);
    expect(r1.created).toBe(3);
    const r2 = importOutline(p, parseOutline('A\n  C\n  D'), null);
    expect(r2.created).toBe(1);
    const a = getChildren(p.codes, null)[0];
    expect(names(p, a.id)).toEqual(['B', 'C', 'D']);
  });
});

describe('Statistik & Suche', () => {
  const p = createSampleProject();
  const idx = buildIndex(p.codes);

  it('zählt Häufigkeiten inkl. Subcodes', () => {
    const freq = codeFrequencies(p, idx);
    const root = idx.roots.find((c) => c.name === 'Arbeitsorganisation')!;
    const f = freq.get(root.id)!;
    expect(f.own).toBe(0);
    expect(f.total).toBeGreaterThan(5);
    expect(f.docsTotal).toBe(3);
    const total = idx.roots.reduce((n, r) => n + freq.get(r.id)!.total, 0);
    expect(total).toBe(Object.keys(p.segments).length);
  });

  it('berechnet Code-Matrix und Überschneidungen', () => {
    const roots = idx.roots.map((r) => r.id);
    const docs = Object.keys(p.documents);
    const m = codeDocumentMatrix(p, roots, docs, true);
    const sum = m.flat().reduce((a, b) => a + b, 0);
    expect(sum).toBe(Object.keys(p.segments).length);
    const co = cooccurrenceMatrix(p, roots, docs, true);
    const res = roots.indexOf(idx.roots.find((c) => c.name === 'Ressourcen & Bewältigung')!.id);
    expect(co[res][res]).toBeGreaterThan(0);
    for (let i = 0; i < roots.length; i++) for (let j = 0; j < roots.length; j++) expect(co[i][j]).toBe(co[j][i]);
  });

  it('findet Textstellen mit Platzhaltern und ODER', () => {
    const docs = Object.values(p.documents);
    expect(searchDocuments(docs, 'Kolleg*').length).toBeGreaterThan(1);
    const or = searchDocuments(docs, 'Laptop OR Bildschirm');
    expect(or.length).toBeGreaterThanOrEqual(3);
    expect(searchDocuments(docs, 'team', { wholeWord: true, caseSensitive: false }).length).toBeGreaterThan(0);
  });

  it('Beispielprojekt ist konsistent', () => {
    const copy = sanitizeProject(structuredClone(p));
    expect(Object.keys(copy.segments).length).toBe(Object.keys(p.segments).length);
    for (const s of Object.values(p.segments)) {
      expect(p.codes[s.codeId]).toBeDefined();
      expect(s.end).toBeGreaterThan(s.start);
    }
    expect(Object.keys(p.segments).length).toBeGreaterThan(25);
  });
});

describe('Textbearbeitung', () => {
  it('verschiebt Segmente nach Einfügungen und Löschungen', async () => {
    const { adjustSegmentsForEdit } = await import('../src/model/segments');
    const oldText = 'Das ist ein Test. Hier steht mehr.';
    const segs: Record<string, import('../src/model/types').Segment> = {};
    const a = addSegment(segs, 'd', 'c', oldText.indexOf('Test'), oldText.indexOf('Test') + 4)!;
    const b = addSegment(segs, 'd', 'c2', oldText.indexOf('Hier'), oldText.length)!;
    const newText = 'Das ist ein kleiner Test. Hier steht mehr.';
    adjustSegmentsForEdit(segs, 'd', oldText, newText);
    expect(newText.slice(segs[a].start, segs[a].end)).toBe('Test');
    expect(newText.slice(segs[b].start, segs[b].end)).toBe('Hier steht mehr.');
    const shorter = 'Das ist ein kleiner Test. mehr.';
    adjustSegmentsForEdit(segs, 'd', newText, shorter);
    expect(shorter.slice(segs[b].start, segs[b].end)).toBe('mehr.');
  });
});

describe('Segment umcodieren', () => {
  it('behält Gewicht, Kommentar und Analysefelder; vereinigt mit berührender Codierung des Zielcodes', async () => {
    const { recodeSegment, makeSegment } = await import('../src/model/segments');
    const segs: Record<string, import('../src/model/types').Segment> = {};
    const a = makeSegment('d', 'eltern', 10, 20, 'wichtig', 'ich');
    a.weight = 80;
    a.paraphrase = 'P';
    segs[a.id] = a;
    // freier Zielcode: nur der Code wechselt, die ID bleibt
    expect(recodeSegment(segs, a.id, 'kind')).toBe(a.id);
    expect(segs[a.id]).toMatchObject({ codeId: 'kind', weight: 80, comment: 'wichtig', paraphrase: 'P', start: 10, end: 20 });
    // eine andere Person hat dieselbe Stelle mit dem Zielcode codiert: bleibt getrennt
    const other = makeSegment('d', 'kind2', 15, 30, '', 'andere');
    segs[other.id] = other;
    expect(recodeSegment(segs, a.id, 'kind2')).toBe(a.id);
    expect(Object.keys(segs)).toHaveLength(2);
    // eigene überlappende Codierung mit dem Zielcode: vereinigen, Gewicht und Kommentar bleiben
    const mine = makeSegment('d', 'ziel', 18, 40, 'zweiter', 'ich');
    segs[mine.id] = mine;
    const merged = recodeSegment(segs, a.id, 'ziel')!;
    expect(segs[merged]).toMatchObject({ codeId: 'ziel', start: 10, end: 40, weight: 80, paraphrase: 'P' });
    expect(segs[merged].comment).toContain('wichtig');
    expect(segs[merged].comment).toContain('zweiter');
    expect(Object.values(segs).filter((s) => s.coderId === 'ich')).toHaveLength(1);
  });
});
