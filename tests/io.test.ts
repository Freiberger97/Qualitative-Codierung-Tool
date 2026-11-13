import { unzipSync, strFromU8, zipSync, strToU8 } from 'fflate';
import { exportQdc, exportQdpx, importQdc, importQdpx, utf16ToCodePoint, codePointToUtf16 } from '../src/io/refi';
import { rtfToText, htmlToText, normalizeText } from '../src/io/importDocs';
import { parseProjectFile, serializeProject } from '../src/io/projectFile';
import { codebookCsv, codebookHtml, codebookMarkdown, codebookOutline } from '../src/io/exportCodebook';
import { createSampleProject } from '../src/model/sample';
import { addCode, addDocument, createEmptyProject } from '../src/model/projectOps';
import { addSegment } from '../src/model/segments';
import { getChildren, preorder } from '../src/model/codeTree';
import { parseOutline } from '../src/model/outline';

describe('REFI-QDA', () => {
  it('rechnet UTF-16 ↔ Codepoints um', () => {
    const t = 'a😀b€c';
    expect(utf16ToCodePoint(t, 3)).toBe(2); // nach dem Emoji
    expect(codePointToUtf16(t, 2)).toBe(3);
    expect(codePointToUtf16(t, utf16ToCodePoint(t, t.length))).toBe(t.length);
  });

  it('exportiert und importiert ein Codebuch (.qdc) verlustfrei', () => {
    const p = createSampleProject();
    const xml = exportQdc(p);
    expect(xml).toContain('urn:QDA-XML:codebook:1.0');
    const { project: q, count } = importQdc(xml);
    expect(count).toBe(Object.keys(p.codes).length);
    const a = preorder(p.codes).map((r) => `${r.depth}:${r.code.name}:${r.code.color}`);
    const b = preorder(q.codes).map((r) => `${r.depth}:${r.code.name}:${r.code.color}`);
    expect(b).toEqual(a);
    const flex = Object.values(q.codes).find((c) => c.name === 'Flexible Zeiteinteilung')!;
    expect(flex.anchorExamples).toContain('Familie passt');
    expect(flex.codingRules).toContain('Nur codieren');
    expect(flex.description).not.toContain('Ankerbeispiel');
  });

  it('exportiert und importiert ein Projekt (.qdpx) mit Segmenten', () => {
    const p = createSampleProject();
    // Sonderzeichen außerhalb der BMP testen
    const doc = addDocument(p, 'Emoji 😀', 'Vorher 😀😀 danach\nZweite Zeile');
    const code = addCode(p, { name: 'Emoji-Code' });
    addSegment(p.segments, doc.id, code.id, doc.text.indexOf('danach'), doc.text.indexOf('danach') + 6, 'Kommentar <&>');
    const zip = exportQdpx(p);
    const files = unzipSync(zip);
    expect(Object.keys(files)).toContain('project.qde');
    const qde = strFromU8(files['project.qde']);
    expect(qde).toContain('urn:QDA-XML:project:1.0');
    expect(qde).toContain('Kommentar &lt;&amp;&gt;');

    const { project: q, warnings } = importQdpx(zip);
    expect(warnings).toEqual([]);
    expect(Object.keys(q.documents)).toHaveLength(Object.keys(p.documents).length);
    expect(Object.keys(q.codes)).toHaveLength(Object.keys(p.codes).length);
    expect(Object.keys(q.segments)).toHaveLength(Object.keys(p.segments).length);
    const qDoc = Object.values(q.documents).find((d) => d.name === 'Emoji 😀')!;
    const seg = Object.values(q.segments).find((s) => s.documentId === qDoc.id)!;
    expect(qDoc.text.slice(seg.start, seg.end)).toBe('danach');
    expect(seg.comment).toBe('Kommentar <&>');
    // Variablen und Memos
    const a = Object.values(q.documents).find((d) => d.name === 'Interview A')!;
    expect(a.variables.Alter).toBe('38');
    expect(a.memo).toContain('reflektierte');
    expect(q.memo).toContain('Forschungsfrage');
    const bewertung = Object.values(q.codes).find((c) => c.name === 'Bewertung Homeoffice')!;
    expect(bewertung.memo).toContain('induktiv');
    // Alle Segmenttexte identisch
    const texts = (proj: typeof p) =>
      Object.values(proj.segments)
        .map((s) => `${proj.codes[s.codeId].name}|${proj.documents[s.documentId].text.slice(s.start, s.end)}`)
        .sort();
    expect(texts(q)).toEqual(texts(p));
  });

  it('importiert QDPX mit CRLF-Texten und PlainTextContent', () => {
    const qde = `<?xml version="1.0" encoding="utf-8"?>
<Project xmlns="urn:QDA-XML:project:1.0" name="Fremdprojekt">
  <CodeBook><Codes>
    <Code guid="11111111-1111-4111-8111-111111111111" name="Eltern" isCodable="true">
      <Code guid="22222222-2222-4222-8222-222222222222" name="Kind" isCodable="true" color="#00FF00"/>
    </Code>
  </Codes></CodeBook>
  <Sources>
    <TextSource guid="33333333-3333-4333-8333-333333333333" name="Doc" plainTextPath="internal://33333333-3333-4333-8333-333333333333.txt">
      <PlainTextSelection guid="44444444-4444-4444-8444-444444444444" startPosition="12" endPosition="22">
        <Coding guid="55555555-5555-4555-8555-555555555555"><CodeRef targetGUID="22222222-2222-4222-8222-222222222222"/></Coding>
      </PlainTextSelection>
    </TextSource>
    <TextSource guid="77777777-7777-4777-8777-777777777777" name="Inline">
      <PlainTextContent>Kurzer Text</PlainTextContent>
      <PlainTextSelection guid="88888888-8888-4888-8888-888888888888" startPosition="0" endPosition="6">
        <Coding guid="99999999-9999-4999-8999-999999999999"><CodeRef targetGUID="11111111-1111-4111-8111-111111111111"/></Coding>
      </PlainTextSelection>
    </TextSource>
    <PDFSource guid="66666666-6666-4666-8666-666666666666" name="PDF"/>
  </Sources>
</Project>`;
    const zip = zipSync({
      'project.qde': new Uint8Array(strToU8(qde)),
      'sources/33333333-3333-4333-8333-333333333333.txt': new Uint8Array(strToU8('Zeile eins\r\nZeile zwei')),
    });
    const { project, warnings } = importQdpx(zip);
    expect(project.name).toBe('Fremdprojekt');
    expect(warnings.length).toBe(1);
    const doc = Object.values(project.documents).find((d) => d.name === 'Doc')!;
    expect(doc.text).toBe('Zeile eins\nZeile zwei');
    const seg = Object.values(project.segments).find((s) => s.documentId === doc.id)!;
    expect(doc.text.slice(seg.start, seg.end)).toBe('Zeile zwei');
    const inline = Object.values(project.documents).find((d) => d.name === 'Inline')!;
    const seg2 = Object.values(project.segments).find((s) => s.documentId === inline.id)!;
    expect(inline.text.slice(seg2.start, seg2.end)).toBe('Kurzer');
    const kind = Object.values(project.codes).find((c) => c.name === 'Kind')!;
    expect(kind.color).toBe('#00ff00');
    expect(project.codes[kind.parentId!].name).toBe('Eltern');
  });
});

describe('Dokumentimport', () => {
  it('wandelt RTF in Text um', () => {
    const rtf =
      "{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}{\\colortbl;\\red0\\green0\\blue0;}{\\*\\generator Test;}" +
      "\\pard I: Wie geht\\'b4s? \\u8222?Gut\\u8220?\\par B: Sch\\'f6n, \\'fcberm\\'e4\\'dfig.\\par #00:01:02-3#\\tab Ende}";
    expect(rtfToText(rtf)).toBe('I: Wie geht´s? „Gut“\nB: Schön, übermäßig.\n#00:01:02-3#\tEnde');
  });

  it('wandelt HTML in Absätze um', () => {
    const t = normalizeText(htmlToText('<h1>Titel</h1><p>Erster <b>Absatz</b></p><p>Zweiter<br>mit Umbruch</p><script>x()</script>'));
    expect(t).toBe('Titel\nErster Absatz\nZweiter\nmit Umbruch');
  });

  it('normalisiert Zeilenumbrüche und Leerzeilen', () => {
    expect(normalizeText('A\r\n\r\nB  \r\n\n\nC\n')).toBe('A\nB\nC');
    expect(normalizeText('A\n\nB', false)).toBe('A\n\nB');
  });
});

describe('Projektdatei & Codebuch-Export', () => {
  it('serialisiert und liest Projekte', () => {
    const p = createSampleProject();
    const q = parseProjectFile(serializeProject(p));
    expect(q.id).toBe(p.id);
    expect(Object.keys(q.segments).length).toBe(Object.keys(p.segments).length);
    expect(parseProjectFile(serializeProject(p), true).id).not.toBe(p.id);
    expect(() => parseProjectFile('{"foo":1}')).toThrow();
    expect(() => parseProjectFile('kein json')).toThrow();
  });

  it('exportiert den Codierleitfaden in mehreren Formaten', () => {
    const p = createSampleProject();
    const md = codebookMarkdown(p);
    expect(md).toContain('## 1 Arbeitsorganisation');
    expect(md).toContain('#### 1.1.1 Flexible Zeiteinteilung');
    expect(md).toContain('**Kodierregeln:**');
    const html = codebookHtml(p, { forWord: true });
    expect(html).toContain('urn:schemas-microsoft-com:office:word');
    expect(html).toContain('<td class="nr">2.2.1</td>');
    const csv = codebookCsv(p);
    expect(csv.split('\r\n')).toHaveLength(Object.keys(p.codes).length + 1);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    // Gliederung ist wieder einlesbar und ergibt dieselbe Struktur
    const outline = parseOutline(codebookOutline(p, true));
    const names = (nodes: ReturnType<typeof parseOutline>): string[] => nodes.flatMap((n) => [n.name, ...names(n.children)]);
    expect(names(outline)).toEqual(preorder(p.codes).map((r) => r.code.name));
  });

  it('leeres Projekt exportiert gültige Dateien', () => {
    const p = createEmptyProject('Leer');
    expect(() => exportQdpx(p)).not.toThrow();
    expect(importQdc(exportQdc(p)).count).toBe(0);
    expect(getChildren(p.codes, null)).toEqual([]);
  });
});
