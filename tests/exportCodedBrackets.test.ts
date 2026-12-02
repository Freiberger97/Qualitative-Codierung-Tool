// „Dokument mit Codierungen“ (Word/HTML) – jede geöffnete Klammer [n wird auch geschlossen n].
// Endet ein Segment hinter dem Zeilenumbruch eines Absatzes (Ende = Anfang des nächsten Absatzes),
// muss die Klammer trotzdem schließen. Solche Bereiche entstehen z. B. beim REFI-QDA-Import (ohne trimRange),
// wenn das andere Programm ganze Absätze samt Absatzende codiert hat.
import { codedDocumentHtml } from '../src/io/exportCodedDocument';
import { exportQdpx, importQdpx } from '../src/io/refi';
import { addCode, addDocument, createEmptyProject } from '../src/model/projectOps';
import { makeSegment } from '../src/model/segments';

function brackets(html: string) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const marks = Array.from(doc.querySelectorAll('td.tx .mk')).map((e) => e.textContent ?? '');
  return { open: marks.filter((m) => m.startsWith('[')).length, close: marks.filter((m) => m.endsWith(']')).length };
}

describe('Klammern im Export „Dokument mit Codierungen“', () => {
  it('Segment inkl. Absatzende (Ende = Anfang des Folgeabsatzes)', () => {
    const p = createEmptyProject('P');
    const text = 'I: Wie war das?\nB: Schwierig.\nI: Danke.';
    const d = addDocument(p, 'Interview', text);
    const c = addCode(p, { name: 'Belastung', parentId: null });
    const s = makeSegment(d.id, c.id, text.indexOf('B:'), text.indexOf('I: Danke'));
    p.segments[s.id] = s;
    const b = brackets(codedDocumentHtml(p, d.id));
    expect(b.open).toBe(1);
    expect(b.close).toBe(1);
  });

  it('nach REFI-Import eines solchen Bereichs', () => {
    const p = createEmptyProject('P');
    const text = 'I: Wie war das?\nB: Schwierig.\nI: Danke.';
    const d = addDocument(p, 'Interview', text);
    const c = addCode(p, { name: 'Belastung', parentId: null });
    const s = makeSegment(d.id, c.id, text.indexOf('B:'), text.indexOf('I: Danke'));
    p.segments[s.id] = s;
    const { project: q } = importQdpx(exportQdpx(p));
    const qd = Object.values(q.documents)[0];
    const b = brackets(codedDocumentHtml(q, qd.id));
    expect(b.close).toBe(b.open);
  });
});
