// HTML-Import (importDocs.htmlToText): Tabellenzellen und Definitionslisten bleiben getrennt, und
// <pre>-Zeilen bleiben eigene Absätze (wie bei RTF-Tabellen und im Taguette-Konverter).

import { htmlToText, normalizeText } from '../src/io/importDocs';

const conv = (html: string) => normalizeText(htmlToText(html));

describe('HTML-Transkripte behalten Wort- und Absatzgrenzen', () => {
  it('Tabelle Sprecher | Text: Zellen bleiben getrennt', () => {
    const t = conv('<table><tr><td>I:</td><td>Wie geht es Ihnen?</td></tr><tr><td>B:</td><td>Gut.</td></tr></table>');
    expect(t).not.toContain('I:Wie');
    expect(t.split('\n')).toHaveLength(2);
  });

  it('Tabelle Merkmal | Wert: keine zusammengeklebten Wörter', () => {
    const t = conv('<table><tr><th>Alter</th><th>Beruf</th></tr><tr><td>34</td><td>Pflegerin</td></tr></table>');
    expect(t).not.toMatch(/AlterBeruf|34Pflegerin/);
  });

  it('<pre>-Transkript: jede Zeile bleibt ein Absatz', () => {
    const t = conv('<pre>I: Wie geht es?\nB: Gut.\nI: Und sonst?</pre>');
    expect(t.split('\n')).toEqual(['I: Wie geht es?', 'B: Gut.', 'I: Und sonst?']);
  });
});
