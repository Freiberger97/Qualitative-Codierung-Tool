import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import {
  exportTaguette,
  importTaguette,
  listTaguetteProjects,
  taguetteHtmlToText,
  textToTaguetteHtml,
  utf8ByteLength,
} from '../src/io/taguette';
import { createSampleProject } from '../src/model/sample';
import { addCode, addDocument } from '../src/model/projectOps';
import { addSegment } from '../src/model/segments';
import { getPath, preorder } from '../src/model/codeTree';
import type { Project } from '../src/model/types';

const require = createRequire(import.meta.url);
const FIXTURE = join(__dirname, 'fixtures', 'taguette_export.sqlite3');

let SQL: SqlJsStatic;
beforeAll(async () => {
  SQL = await initSqlJs({ wasmBinary: readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')) as unknown as ArrayBuffer });
});

/** Segmente als vergleichbare Liste "Codepfad | Dokument | Text" */
function segmentTexts(p: Project): string[] {
  return Object.values(p.segments)
    .map((s) => `${getPath(p.codes, s.codeId, '/')} | ${p.documents[s.documentId].name} | ${p.documents[s.documentId].text.slice(s.start, s.end)}`)
    .sort();
}

describe('Taguette: HTML ↔ Text', () => {
  it('bildet Byte-Positionen auf Zeichenpositionen ab', () => {
    const html = '<h1>Ä</h1>\n<p>a <b>😀</b>  b</p><p>x<br>y</p><ul><li>eins</li><li>zwei</li></ul>';
    const { text, map, mapEnd } = taguetteHtmlToText(html);
    expect(text).toBe('Ä\na 😀 b\nx\ny\neins\nzwei');
    // Taguette-Text (Textknoten): "Ä" "\n" "a " "😀" "  b" "x" "y" "eins" "zwei"
    const tg = 'Ä\na 😀  bxyeinszwei';
    const at = (needle: string) => utf8ByteLength(tg.slice(0, tg.indexOf(needle)));
    expect(text.slice(map(at('😀')), mapEnd(at('😀') + 4))).toBe('😀');
    expect(text.slice(map(at('zwei')), mapEnd(at('zwei') + 4))).toBe('zwei');
    expect(text.slice(map(at('y')), mapEnd(at('eins') + 4))).toBe('y\neins');
    // Ende einer Markierung genau an einer Absatzgrenze schließt den Umbruch nicht ein
    expect(text.slice(map(at('x')), mapEnd(at('y')))).toBe('x');
  });

  it('erzeugt HTML, dessen Textinhalt dem Klartext entspricht', () => {
    const text = 'Zeile <1> & "2"\n\n  Einrückung 😀';
    const html = textToTaguetteHtml(text);
    expect(html).toBe('<p>Zeile &lt;1&gt; &amp; "2"</p>\n<p></p>\n<p>  Einrückung 😀</p>');
    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
    expect(doc.body.textContent).toBe(text);
  });
});

describe('Taguette: Import einer echten Taguette-Datei', () => {
  const bytes = new Uint8Array(readFileSync(FIXTURE));
  const expected = JSON.parse(readFileSync(FIXTURE + '.expected.json', 'utf-8')) as { doc: string; phrase: string; tags: string[] }[];

  it('listet Projekte', () => {
    expect(listTaguetteProjects(SQL, bytes)).toEqual([
      { id: 1, name: 'Taguette Testprojekt', documents: 2, tags: 5, highlights: 5 },
    ]);
  });

  it('übernimmt Dokumente, Tag-Hierarchie und alle Markierungen exakt', () => {
    const { project, warnings } = importTaguette(SQL, bytes);
    expect(warnings).toEqual([]);
    expect(project.name).toBe('Taguette Testprojekt');
    expect(project.memo).toContain('Forschungsfrage');
    expect(preorder(project.codes).map((r) => `${r.depth}:${r.code.name}`)).toEqual([
      '0:Arbeit',
      '1:Zeit',
      '1:Ort',
      '0:Belastung',
      '1:psychisch',
      '0:Kontakt',
    ]);
    const zeit = Object.values(project.codes).find((c) => c.name === 'Zeit')!;
    expect(zeit.description).toBe('Arbeitszeit');
    const docA = Object.values(project.documents).find((d) => d.name === 'Interview Ä')!;
    expect(docA.text).toBe(
      'Interview Ä\nI: Wie geht es Ihnen?\nB: Größtenteils gut, aber die Übergänge sind „fließend“ 😀 – schwierig.\nI: Und im Team?\nB: Der Kontakt fehlt mir sehr.',
    );
    expect(docA.memo).toBe('Memo zum Interview');
    // Jede Taguette-Markierung landet mit jedem ihrer Tags auf genau dem erwarteten Text
    const want = expected.flatMap((e) => e.tags.map((t) => `${t.split('.').join('/')} | ${e.doc} | ${e.phrase}`)).sort();
    expect(segmentTexts(project)).toEqual(want);
  });

  it('ohne Trennzeichen bleiben Tags flach', () => {
    const { project } = importTaguette(SQL, bytes, { separator: null });
    expect(preorder(project.codes).every((r) => r.depth === 0)).toBe(true);
    expect(Object.values(project.codes).map((c) => c.name)).toContain('Arbeit.Zeit');
  });

  it('erkennt Nicht-Taguette-Dateien', () => {
    expect(() => importTaguette(SQL, new Uint8Array([1, 2, 3, 4]))).toThrow();
    const db = new SQL.Database();
    db.exec('CREATE TABLE foo (x)');
    expect(() => importTaguette(SQL, db.export())).toThrow(/keine Taguette-Projektdatei/);
  });
});

describe('Taguette: Export und Rundreise', () => {
  function richProject() {
    const p = createSampleProject();
    const doc = addDocument(p, 'Sonderzeichen <&> 😀', 'Erste Zeile mit „Zitat“ & <Tag>\n\nNach Leerzeile: 😀 Emoji\n  eingerückt');
    const code = addCode(p, { name: 'z.B. Punkt im Namen', description: 'Definition', anchorExamples: '„Anker“', codingRules: 'Regel' });
    p.codes[code.id].memo = 'Ein Memo';
    addSegment(p.segments, doc.id, code.id, doc.text.indexOf('😀 Emoji'), doc.text.indexOf('😀 Emoji') + 8);
    addSegment(p.segments, doc.id, code.id, 0, doc.text.indexOf('\n\n'));
    // zwei Codes auf exakt demselben Bereich → eine Taguette-Markierung mit zwei Tags
    const other = Object.values(p.codes).find((c) => c.name === 'Isolation')!;
    addSegment(p.segments, doc.id, other.id, 0, doc.text.indexOf('\n\n'));
    return p;
  }

  it('erzeugt eine gültige Taguette-Datenbank', () => {
    const { bytes, lost } = exportTaguette(SQL, richProject());
    expect(lost).toEqual(expect.arrayContaining(['Codefarben', 'Dokumentvariablen', 'Dokumentgruppen', 'Segment-Kommentare']));
    const db = new SQL.Database(bytes);
    expect(db.exec('SELECT version_num FROM alembic_version')[0].values).toEqual([['db5e31a0233d']]);
    expect(db.exec('PRAGMA application_id')[0].values[0][0]).toBe(0x54677474);
    const paths = db.exec('SELECT path FROM tags ORDER BY id')[0].values.map((r) => r[0]);
    expect(paths).toContain('Arbeitsorganisation.Arbeitszeit.Flexible Zeiteinteilung');
    expect(paths).toContain('z\u2024B\u2024 Punkt im Namen');
    const created = db.exec('SELECT created FROM projects')[0].values[0][0] as string;
    expect(created).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{6}$/);
    const multi = db.exec('SELECT highlight_id, COUNT(*) FROM highlight_tags GROUP BY highlight_id HAVING COUNT(*) > 1')[0];
    expect(multi.values.length).toBeGreaterThan(0);
    db.close();
  });

  it('Rundreise QualiCode → Taguette → QualiCode erhält Codes und Segmente', () => {
    const p = richProject();
    const { bytes } = exportTaguette(SQL, p);
    const { project: q } = importTaguette(SQL, bytes);
    expect(preorder(q.codes).map((r) => `${r.depth}:${r.code.name}`)).toEqual(preorder(p.codes).map((r) => `${r.depth}:${r.code.name}`));
    expect(segmentTexts(q)).toEqual(segmentTexts(p));
    const punkt = Object.values(q.codes).find((c) => c.name === 'z.B. Punkt im Namen')!;
    expect(punkt).toMatchObject({ description: 'Definition', anchorExamples: '„Anker“', codingRules: 'Regel', memo: 'Ein Memo' });
    for (const d of Object.values(p.documents)) {
      const qd = Object.values(q.documents).find((x) => x.name === d.name)!;
      expect(qd.text).toBe(d.text.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).join('\n').replace(/\n+/g, '\n'));
    }

    // Für die Prüfung mit echtem Taguette (tests/verify_taguette.py) optional ablegen
    if (process.env.TAGUETTE_VERIFY_DIR) {
      const dir = process.env.TAGUETTE_VERIFY_DIR;
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'qualicode_export.sqlite3'), bytes);
      const exp = Object.values(p.segments).map((s) => ({
        doc: p.documents[s.documentId].name.slice(0, 50),
        text: p.documents[s.documentId].text.slice(s.start, s.end),
        path: [...getPath(p.codes, s.codeId, '\u0000').split('\u0000')].map((n) => n.split('.').join('\u2024')).join('.'),
      }));
      writeFileSync(join(dir, 'qualicode_export.expected.json'), JSON.stringify(exp, null, 1));
    }
  });
});
