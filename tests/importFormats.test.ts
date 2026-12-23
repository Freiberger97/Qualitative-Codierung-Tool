// Dokumentimport: Umbrüche, Tabellen, Kodierungen, nachverfolgte Änderungen, falsch benannte Dateien
import { strToU8, zipSync } from 'fflate';
import { htmlToText, importDocumentFile, normalizeText, rtfToText } from '../src/io/importDocs';
import { docxToText } from '../src/io/docx';

const u8 = (s: string) => new Uint8Array(strToU8(s));
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"';
const docx = (body: string, main = 'word/document.xml') =>
  zipSync({
    '_rels/.rels': u8(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${main}"/></Relationships>`,
    ),
    [main.replace(/^\//, '')]: u8(`<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>${body}</w:body></w:document>`),
  });
const p = (...runs: string[]) => `<w:p>${runs.map((r) => (r.startsWith('<') ? r : `<w:r><w:t xml:space="preserve">${r}</w:t></w:r>`)).join('')}</w:p>`;
const text = (body: string) => normalizeText(docxToText(docx(body)));
const file = (name: string, data: Uint8Array | string) => {
  const bytes = typeof data === 'string' ? u8(data) : data;
  // jsdom: File.arrayBuffer fehlt
  return Object.assign(new File([bytes as BlobPart], name), { arrayBuffer: async () => bytes.slice().buffer });
};
const read = async (name: string, data: Uint8Array | string) => (await importDocumentFile(file(name, data))).text;

describe('DOCX', () => {
  it('manuelle Umbrüche werden Zeilen', () => {
    expect(text(p('I: Wie geht es Ihnen?', '<w:r><w:br/></w:r>', 'B: Gut.', '<w:r><w:br w:type="page"/></w:r>', 'nach', '<w:r><w:cr/></w:r>', 'zwei'))).toBe('I: Wie geht es Ihnen?\nB: Gut.\nnach\nzwei');
  });
  it('Tabellen: Sprecher und Text bleiben in einer Zeile', () => {
    const tc = (...ps: string[]) => `<w:tc><w:tcPr/>${ps.join('')}</w:tc>`;
    expect(text(`<w:tbl><w:tr>${tc(p('I:'))}${tc(p('Frage eins?'))}</w:tr><w:tr>${tc(p('B:'))}${tc(p('Antwort.'), p('Zweiter Absatz.'))}</w:tr></w:tbl>${p('Ende')}`)).toBe(
      'I:\tFrage eins?\nB:\tAntwort.\nZweiter Absatz.\nEnde',
    );
  });
  it('nachverfolgte Änderungen gelten als angenommen', () => {
    expect(
      text(
        `${p('Ich ', '<w:del><w:r><w:delText>nicht </w:delText></w:r></w:del>', '<w:ins><w:r><w:t>sehr </w:t></w:r></w:ins>', 'gern')}<w:p><w:pPr><w:rPr><w:del/></w:rPr></w:pPr><w:r><w:t>eins</w:t></w:r></w:p>${p('zwei')}`,
      ),
    ).toBe('Ich sehr gern\neinszwei');
  });
  it('Textfelder nur einmal, Tabulatoren, Bindestriche und Symbole', () => {
    const box = `<w:txbxContent>${p('Kasten')}</w:txbxContent>`;
    const alt = `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wps:txbx>${box}</wps:txbx></w:drawing></mc:Choice><mc:Fallback><w:pict>${box}</w:pict></mc:Fallback></mc:AlternateContent></w:r>`;
    expect(text(p('A', alt, 'B'))).toBe('A\nKasten\nB');
    expect(text(p('A', '<w:r><w:tab/><w:noBreakHyphen/><w:sym w:font="Wingdings" w:char="F0E0"/></w:r>', 'B'))).toMatch(/^A\t-\S+B$/u);
  });
  it('findet das Dokument auch unter anderem Namen', () => {
    expect(normalizeText(docxToText(docx(p('Hallo'), '/word/document2.xml')))).toBe('Hallo');
  });
  it('beschädigte Dateien: verständliche Meldung', async () => {
    await expect(read('a.docx', 'kein Word')).rejects.toThrow(/keine gültige DOCX/);
    await expect(read('a.docx', docx(p('x')).slice(0, 60))).rejects.toThrow(/keine gültige DOCX/);
    await expect(read('leer.docx', '')).rejects.toThrow(/leer/);
    await expect(read('geheim.docx', Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1))).rejects.toThrow(/Kennwort/);
  });
});

describe('RTF', () => {
  it('nicht-westliche Zeichensätze', () => {
    expect(rtfToText(String.raw`{\rtf1\ansi\ansicpg1251 \'cf\'f0\'e8\'e2\'e5\'f2}`)).toBe('Привет');
    expect(rtfToText(String.raw`{\rtf1\ansi\ansicpg1250 \'e8 \'f8}`)).toBe('č ř');
    // Schrift mit eigenem Zeichensatz im westlichen Dokument
    expect(rtfToText(String.raw`{\rtf1\ansi\ansicpg1252{\fonttbl{\f0 Arial;}{\f1\fcharset204 Arial Cyr;}}\f0 Gr\'fc\'dfe {\f1 \'cf\'f0} \'84ja\'93}`)).toBe('Grüße Пр „ja“');
  });
  it('Unicode mit Ersatzzeichen und nachverfolgte Löschungen', () => {
    expect(rtfToText(String.raw`{\rtf1\ansi\uc1 \u1055\'cf\u1088\'f0!}`)).toBe('Пр!');
    expect(rtfToText(String.raw`{\rtf1\ansi Ich {\deleted nicht \u252\'fc}sehr gern}`)).toBe('Ich sehr gern');
  });
});

describe('HTML', () => {
  it('Tabellen aus Word und LibreOffice (<p> in jeder Zelle)', () => {
    expect(normalizeText(htmlToText('<table><tr><td><p>I:</p></td><td>\n<p>Frage?</p></td></tr><tr><td><p>B:</p></td><td><p>Eins.</p><p>Zwei.</p></td></tr></table><p>Ende</p>'))).toBe('I: Frage?\nB: Eins.\nZwei.\nEnde');
  });
});

describe('Der Inhalt zählt, nicht die Endung', () => {
  it('liest falsch benannte Dateien richtig', async () => {
    expect(await read('a.rtf', docx(p('Word')))).toBe('Word');
    expect(await read('a.html', docx(p('Word')))).toBe('Word');
    expect(await read('a.doc', String.raw`{\rtf1\ansi Hallo}`)).toBe('Hallo');
    expect(await read('a.txt', String.raw`{\rtf1\ansi Hallo}`)).toBe('Hallo');
    expect(await read('a.doc', '\uFEFF<!DOCTYPE html><html><body><p>Eins</p><p>Zwei</p></body></html>')).toBe('Eins\nZwei');
    expect(await read('a.rtf', 'nur Text')).toBe('nur Text');
    expect(await read('a.md', '# Titel mit <b>')).toBe('# Titel mit <b>');
  });
  it('sagt bei fremden Formaten, was zu tun ist', async () => {
    await expect(read('a.odt', zipSync({ 'content.xml': u8('<x/>') }))).rejects.toThrow(/als DOCX/);
    await expect(read('a.pdf', 'kein PDF')).rejects.toThrow(/PDF-Datei ist beschädigt/);
  });
});
