// Per Drag & Drop landen auch nicht unterstützte Formate in importDocumentFile (die Dateiauswahl
// filtert über „accept“, das Ablegen nicht). Sie werden abgelehnt statt als Zeichensalat importiert.
// Typische Fälle: Word 97–2003 (.doc), LibreOffice (.odt), Excel (.xlsx), ZIP.
import { zipSync, strToU8 } from 'fflate';
import { importDocumentFile } from '../src/io/importDocs';

// jsdom-File kennt kein arrayBuffer() → schlankes Ersatzobjekt
function fileOf(bytes: Uint8Array, name: string): File {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return { name, size: bytes.byteLength, type: '', arrayBuffer: async () => buf } as unknown as File;
}

it('Kontrolle: Ersatz-File funktioniert für .txt', async () => {
  const r = await importDocumentFile(fileOf(strToU8('I: Hallo\nB: Tag'), 'a.txt'));
  expect(r.text).toBe('I: Hallo\nB: Tag');
});

describe('nicht unterstützte Binärformate werden abgelehnt statt als Zeichensalat importiert', () => {
  it('.odt (ZIP mit content.xml)', async () => {
    const odt = zipSync({
      mimetype: [strToU8('application/vnd.oasis.opendocument.text'), { level: 0 }],
      'content.xml': strToU8('<office:document-content><office:body><office:text><text:p>I: Wie geht es Ihnen?</text:p></office:text></office:body></office:document-content>'),
    });
    await expect(importDocumentFile(fileOf(odt, 'Interview_03.odt'))).rejects.toThrow();
  });

  it('.doc (Word 97–2003, OLE2-Container)', async () => {
    const ole = new Uint8Array(4096);
    ole.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    for (let i = 8; i < ole.length; i++) ole[i] = (i * 37) & 0xff;
    await expect(importDocumentFile(fileOf(ole, 'Interview_04.doc'))).rejects.toThrow();
  });

  it('UTF-16-Text (mit BOM) bleibt erlaubt', async () => {
    const body = 'I: Hallo\nB: Tag';
    const bytes = new Uint8Array(2 + body.length * 2);
    bytes.set([0xff, 0xfe]);
    for (let i = 0; i < body.length; i++) bytes[2 + i * 2] = body.charCodeAt(i);
    expect((await importDocumentFile(fileOf(bytes, 'utf16.txt'))).text).toBe(body);
  });
});
