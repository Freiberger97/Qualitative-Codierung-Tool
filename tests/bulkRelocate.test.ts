import 'fake-indexeddb/auto';
import { produce } from 'immer';
import { createSampleProject } from '../src/model/sample';
import { useStore, openProject, applyExternalProject } from '../src/store/store';
import * as A from '../src/store/actions';
import { resolveAutocode, chunkDocument } from '../src/ai/tasks';

describe('Geprüfte KI-Vorschläge nach einer Textänderung', () => {
  it('werden am geänderten Text wiedergefunden oder übersprungen', () => {
    const start = { ...createSampleProject(), id: 'p-bulk' };
    openProject(start);
    const doc = Object.values(start.documents)[0];
    const code = Object.values(start.codes)[0];
    const phrase = 'Ich kann mir den Tag so einteilen';
    const gone = 'Das ist eigentlich das Schönste daran';
    const [chunk] = chunkDocument(start, doc, false);
    const para = chunk.paras.find((p) => doc.text.slice(p.start, p.end).includes(phrase))!;
    const proposals = resolveAutocode(doc, chunk, {
      matches: [
        { paragraph: para.index + 1, quote: phrase, reason: 'a' },
        { paragraph: para.index + 1, quote: gone, reason: 'b' },
      ],
    });
    expect(proposals.map((p) => p.text)).toEqual([gone, phrase]);
    // inzwischen übernimmt der Abgleich eine Änderung eines Kollegen: Text vorne eingefügt, ein Satz gestrichen
    applyExternalProject(
      produce(useStore.getState().project!, (d) => {
        d.documents[doc.id].text = `Vorbemerkung der Kollegin.\n${d.documents[doc.id].text.replace(gone, 'Gut')}`;
      }),
    );
    const before = Object.keys(useStore.getState().project!.segments).length;
    const stats = { stale: 0 };
    const n = A.addSegmentsBulk(
      code.id,
      proposals.map((p) => ({ documentId: p.docId, start: p.start, end: p.end, text: p.text, comment: '' })),
      'KI',
      stats,
    );
    const p = useStore.getState().project!;
    expect(n).toBe(1);
    expect(stats.stale).toBe(1);
    const added = Object.values(p.segments).filter((s) => s.codeId === code.id && s.documentId === doc.id && s.comment === '');
    expect(Object.keys(p.segments).length).toBeGreaterThanOrEqual(before);
    expect(added.some((s) => p.documents[doc.id].text.slice(s.start, s.end) === phrase)).toBe(true);
  });
});
