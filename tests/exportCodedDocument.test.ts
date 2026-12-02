import { produce } from 'immer';
import { codedDocumentHtml, tint } from '../src/io/exportCodedDocument';
import { createSampleProject } from '../src/model/sample';
import { addDocument } from '../src/model/projectOps';
import { addSegment } from '../src/model/segments';

/** sichtbarer Text des Exports (ohne Markup) */
const plain = (html: string) =>
  html
    .replace(/<style>[\s\S]*?<\/style>/, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');

describe('Dokument mit Codierungen exportieren', () => {
  it('Text vollständig, Klammern an Anfang und Ende, Codes in der Randspalte', () => {
    let docId = '';
    let p = createSampleProject();
    const [c1, c2] = Object.values(p.codes);
    p = produce(p, (d) => {
      docId = addDocument(d, 'Test <Dokument>', 'Erster Absatz mit Text.\nZweiter Absatz & mehr.').id;
      addSegment(d.segments, docId, c1.id, 0, 13); // „Erster Absatz“
      const inner = addSegment(d.segments, docId, c2.id, 7, 22)!; // „Absatz mit Text“ – überlappt
      d.segments[inner].comment = 'wichtig <b>';
      d.segments[inner].weight = 80;
      addSegment(d.segments, docId, c1.id, 15, 46); // über die Absatzgrenze
      d.documents[docId].variables = { Alter: '39' };
      d.variableNames.push('Alter');
    });
    const html = codedDocumentHtml(p, docId);
    const text = plain(html);
    // Kopf: Name maskiert, Variablen, Zahl der Codierungen
    expect(html).toContain('<h1>Test &lt;Dokument&gt;</h1>');
    expect(text).toContain('Alter: 39');
    expect(text).toMatch(/3 Codierungen/);
    // Klammern: [1 Erster [2Absatz1] …  – jede Codierung öffnet und schließt genau einmal
    for (const n of [1, 2, 3]) {
      expect(text.split(`[${n}`).length - 1).toBeGreaterThanOrEqual(1);
      expect((html.match(new RegExp(`>${n}\\]<`, 'g')) ?? []).length).toBe(1);
    }
    expect(text).toContain('[1Erster [2Absatz1]');
    // der Text selbst steht lückenlos da (ohne die Klammern gelesen)
    const body = text.replace(/\[\d+\]?|\d+\]/g, '');
    expect(body).toContain('Erster Absatz mit Text.');
    expect(body).toContain('Zweiter Absatz & mehr.');
    // Randspalte: Code, Gewicht, Kommentar (maskiert); Legende mit Häufigkeit
    expect(text).toContain(c2.name);
    expect(text).toContain('Gewicht 80');
    expect(html).toContain('wichtig &lt;b&gt;');
    expect(text).toMatch(new RegExp(`${c1.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(2\\)`));
    // farbig hinterlegt in der hellen Fassung der Codefarbe
    expect(html).toContain(`background-color:${tint(c1.color)}`);
  });

  it('Zeitmarken erscheinen lesbar, nicht als Rohtext', () => {
    let docId = '';
    const p = produce(createSampleProject(), (d) => {
      docId = addDocument(d, 'Transkript', 'I: Wie war das? #00:00:05-0#\nB: Gut. #00:01:23-4#').id;
    });
    const text = plain(codedDocumentHtml(p, docId));
    expect(text).toContain('[0:05]');
    expect(text).toContain('[1:23]');
    expect(text).not.toContain('#00:01:23-4#');
  });

  it('für Word mit Office-Namensräumen; unbekanntes Dokument ergibt nichts', () => {
    const p = createSampleProject();
    const doc = Object.values(p.documents)[0];
    expect(codedDocumentHtml(p, doc.id, { forWord: true })).toContain('urn:schemas-microsoft-com:office:word');
    expect(codedDocumentHtml(p, 'gibt-es-nicht')).toBe('');
    expect(tint('#000000')).toBe('#b8b8b8');
    expect(tint('kein-hex')).toBe('#eef1f5');
  });
});

describe('Farben aus Dateien', () => {
  it('eine präparierte Codefarbe kommt nicht als HTML in Exporte', async () => {
    const { parseProjectFile, serializeProject } = await import('../src/io/projectFile');
    const { codebookHtml } = await import('../src/io/exportCodebook');
    const evil = '#fff"><img src=x onerror=alert(1)>';
    const p = createSampleProject();
    const code = Object.values(p.codes)[0];
    const coder = { id: 'c1', name: 'X', color: 'red" onmouseover="alert(1)' };
    const crafted = produce(p, (d) => {
      d.codes[code.id].color = evil;
      d.coders = { c1: coder };
    });
    const loaded = parseProjectFile(serializeProject(crafted));
    expect(loaded.codes[code.id].color).toBe('#ffffff');
    expect(loaded.coders.c1.color).toBe('#5b6472');
    // gültige Farben bleiben unverändert (auch Großschreibung)
    const upper = parseProjectFile(serializeProject(produce(p, (d) => void (d.codes[code.id].color = '#E6194B'))));
    expect(upper.codes[code.id].color).toBe('#E6194B');
    // Exporte maskieren auch ohne vorheriges Laden
    const doc = Object.values(p.documents)[0];
    for (const html of [codedDocumentHtml(crafted, doc.id), codebookHtml(crafted)]) expect(html).not.toContain('onerror');
  });
});
