// Each test asserts the CORRECT behaviour; all of them fail on the current code.
import 'fake-indexeddb/auto';
import { vi } from 'vitest';
import { zipSync, strToU8 } from 'fflate';

let nextPick: string | null = null;
vi.mock('../src/components/common/CodePicker', () => ({ ROOT_CHOICE: '__root__', pickCode: () => Promise.resolve(nextPick) }));

import { useStore, openProject } from '../src/store/store';
import * as A from '../src/store/actions';
import { addCode, addDocument, createEmptyProject, sanitizeProject } from '../src/model/projectOps';
import { addSegment, adjustSegmentsForEdit, expandToSentence } from '../src/model/segments';
import { anonymizeProject, mappingCsv, parseMappingCsv, type Replacement } from '../src/model/anonymize';
import { runCodeQuery } from '../src/model/query';
import { decodeText, rtfToText } from '../src/io/importDocs';
import { importQdpx } from '../src/io/refi';
import { linesToText, type PdfLine } from '../src/io/pdf';
import type { Segment } from '../src/model/types';

describe('F1 adjustSegmentsForEdit', () => {
  it('a) two typo fixes in one save keep the segment in between', () => {
    const oldText = 'Erster Absatz mit Tipfehler.\nZweiter Absatz: wichtige Aussage hier.\nDritter Absatz mit Feler.';
    const newText = 'Erster Absatz mit Tippfehler.\nZweiter Absatz: wichtige Aussage hier.\nDritter Absatz mit Fehler.';
    const segs: Record<string, Segment> = {};
    const s = oldText.indexOf('wichtige Aussage');
    const id = addSegment(segs, 'd', 'c', s, s + 16)!;
    adjustSegmentsForEdit(segs, 'd', oldText, newText);
    expect(newText.slice(segs[id].start, segs[id].end)).toBe('wichtige Aussage');
  });
  it('b) deleting one of two adjacent emoji does not cut a surrogate pair', () => {
    const oldText = 'Das war 😀😁 toll.';
    const newText = 'Das war 😁 toll.';
    const segs: Record<string, Segment> = {};
    const id = addSegment(segs, 'd', 'c', oldText.indexOf('😁'), oldText.length)!;
    adjustSegmentsForEdit(segs, 'd', oldText, newText);
    expect(newText.slice(segs[id].start, segs[id].end)).toBe('😁 toll.');
  });
});

describe('F2 anonymizeProject(includeNotes)', () => {
  it('removes the name everywhere in the project', () => {
    const p = createEmptyProject('Studie Müller GmbH');
    const code = addCode(p, { name: 'Konflikt mit Müller' }).id; // e.g. in-vivo code
    const doc = addDocument(p, 'Interview 1', 'Frau Müller sagt etwas.').id;
    const seg = addSegment(p.segments, doc, code, 0, 22)!;
    Object.assign(p.segments[seg], { paraphrase: 'Müller berichtet von Konflikten', generalization: 'Müller hat Konflikte', reduction: 'Konflikte (Müller)' });
    p.variableNames.push('Name');
    p.documents[doc].variables = { Name: 'Müller' };
    p.documents[doc].media = { name: 'Interview Müller.mp3', type: 'audio/mpeg', size: 1, kind: 'audio' };
    p.documentGroups.g = { id: 'g', name: 'Abteilung Müller', order: 0 };
    p.logbook.x = { id: 'x', date: '2026-01-01', category: 'Methode', text: 'Interview mit Müller geführt', createdAt: '', updatedAt: '' };
    p.changelog.y = { id: 'y', at: '2026-01-01T00:00:00Z', by: 'me', label: 'Dokument „Interview Müller“ importiert', count: 1 };
    anonymizeProject(p, [{ find: 'Müller', replace: '[Person A]' }], { includeNotes: true });
    expect(JSON.stringify(p).match(/[^"]*Müller[^"]*/g)).toBeNull();
  });
  it('matches a decomposed umlaut (NFD, e.g. from macOS file names / PDFs)', () => {
    const p = createEmptyProject('T');
    addDocument(p, 'D', 'Frau Mu\u0308ller sagt.');
    expect(anonymizeProject(p, [{ find: 'Müller', replace: '[P]' }]).counts).toEqual([1]);
  });
});

describe('F3 mapping list', () => {
  it('survives download + reload', () => {
    const rules: Replacement[] = [
      { find: 'Müller, Anna', replace: '[Person A]' },
      { find: '0\\d{2,5}[ /-]?\\d{3,}', replace: '[Telefon]', regex: true },
    ];
    expect(parseMappingCsv(mappingCsv(rules, [1, 2]))).toEqual(rules.map((r) => ({ find: r.find, replace: r.replace, regex: !!r.regex })));
  });
});

describe('F4 changeSegmentCode', () => {
  it('keeps weight and paraphrase/reduction', async () => {
    const p = createEmptyProject('T');
    const a = addCode(p, { name: 'A' }).id;
    const b = addCode(p, { name: 'B' }).id;
    const d = addDocument(p, 'D', 'Eins zwei drei vier fünf.').id;
    openProject(p);
    const seg = A.applyCode(a, { documentId: d, start: 5, end: 14 })!;
    A.setSegmentWeight(seg, 80);
    A.setSegmentAnalysis(seg, 'paraphrase', 'Paraphrase X');
    A.setSegmentAnalysis(seg, 'reduction', 'Reduktion Y');
    nextPick = b;
    await A.changeSegmentCode(seg);
    const [after] = Object.values(useStore.getState().project!.segments);
    expect(after).toMatchObject({ codeId: b, weight: 80, paraphrase: 'Paraphrase X', reduction: 'Reduktion Y' });
  });
});

describe('F5 runCodeQuery with nested codes', () => {
  const setup = () => {
    const p = createEmptyProject('Q');
    const A0 = addCode(p, { name: 'A' }).id;
    const A1 = addCode(p, { name: 'A1', parentId: A0 }).id;
    const A2 = addCode(p, { name: 'A2', parentId: A0 }).id;
    const B = addCode(p, { name: 'B' }).id;
    const d = addDocument(p, 'D', 'x'.repeat(100)).id;
    return { p, A0, A1, A2, B, s1: addSegment(p.segments, d, A1, 0, 10)!, s2: addSegment(p.segments, d, A2, 20, 30)!, s3: addSegment(p.segments, d, B, 5, 15)! };
  };
  it('A (incl. subcodes) NOT A1 excludes the A1 segments', () => {
    const { p, A0, A1, s2 } = setup();
    expect(runCodeQuery(p, { codeIds: [A0], includeSubcodes: true, mode: 'any', excludeCodeIds: [A1] }).map((s) => s.id)).toEqual([s2]);
  });
  it('A AND A1 AND B (overlap) returns both overlapping segments, not only one of the pair', () => {
    const { p, A0, A1, B, s1, s3 } = setup();
    expect(runCodeQuery(p, { codeIds: [A0, A1, B], includeSubcodes: true, mode: 'overlap' }).map((s) => s.id).sort()).toEqual([s1, s3].sort());
  });
});

describe('F6 text import', () => {
  it('UTF-8 file containing a literal U+FFFD stays UTF-8', () => {
    expect(decodeText(new TextEncoder().encode('Müller sagt: das war \uFFFD schön.').buffer as ArrayBuffer)).toContain('Müller');
  });
  it('UTF-16 LE file with BOM', () => {
    const s = 'Hällo';
    const bytes = new Uint8Array(2 + s.length * 2);
    bytes.set([0xff, 0xfe]);
    for (let i = 0; i < s.length; i++) bytes.set([s.charCodeAt(i) & 0xff, s.charCodeAt(i) >> 8], 2 + i * 2);
    expect(decodeText(bytes.buffer)).toBe('Hällo');
  });
  it('RTF table rows/cells are separated', () => {
    const rtf = '{\\rtf1\\ansi \\trowd\\cellx1000\\cellx5000 I:\\cell Wie geht es?\\cell\\row \\trowd\\cellx1000\\cellx5000 B:\\cell Gut.\\cell\\row }';
    expect(rtfToText(rtf)).not.toContain('es?B:'); // currently "I:Wie geht es?B:Gut."
  });
  it('PDF: suspended hyphen at line end', () => {
    const mk = (text: string, y: number): PdfLine => ({ text, x: 50, right: 500, y, height: 10, page: 1 });
    expect(linesToText([mk('Wir sprachen lange über die Vor-', 700), mk('und Nachteile der Arbeit im Homeoffice.', 688)])).toContain('Vor- und Nachteile');
  });
});

describe('F7 REFI import', () => {
  it('embedded PlainTextContent with leading whitespace keeps offsets', () => {
    const content = '\n  Titel\nHallo Welt, das ist ein Test.';
    const s = content.indexOf('Hallo');
    const qde = `<?xml version="1.0" encoding="utf-8"?><Project xmlns="urn:QDA-XML:project:1.0" name="X"><CodeBook><Codes>
<Code guid="11111111-1111-4111-8111-111111111111" name="C" isCodable="true"/></Codes></CodeBook><Sources>
<TextSource guid="77777777-7777-4777-8777-777777777777" name="Inline"><PlainTextContent>${content}</PlainTextContent>
<PlainTextSelection guid="88888888-8888-4888-8888-888888888888" startPosition="${s}" endPosition="${s + 5}">
<Coding guid="99999999-9999-4999-8999-999999999999"><CodeRef targetGUID="11111111-1111-4111-8111-111111111111"/></Coding>
</PlainTextSelection></TextSource></Sources></Project>`;
    const { project } = importQdpx(zipSync({ 'project.qde': new Uint8Array(strToU8(qde)) }));
    const doc = Object.values(project.documents)[0];
    const seg = Object.values(project.segments)[0];
    expect(doc.text.slice(seg.start, seg.end)).toBe('Hallo'); // currently "lo We"
  });
});

describe('F8 sanitizeProject', () => {
  it('breaking a cycle A<->B leaves the ordinary subcode C under A', () => {
    const p = createEmptyProject('T');
    const c = addCode(p, { name: 'C' }).id; // created before its later parent
    const a = addCode(p, { name: 'A' }).id;
    const b = addCode(p, { name: 'B' }).id;
    p.codes[c].parentId = a;
    p.codes[a].parentId = b;
    p.codes[b].parentId = a;
    sanitizeProject(p);
    expect(p.codes[c].parentId).toBe(a); // currently null
  });
});

describe('F9 expandToSentence', () => {
  it('a selection that already is one sentence stays one sentence', () => {
    const text = 'Satz eins. Satz zwei. Satz drei.';
    const [s, e] = expandToSentence(text, 0, 10);
    expect(text.slice(s, e)).toBe('Satz eins.'); // currently "Satz eins. Satz zwei."
  });
});

import { cohenKappa, kappaLabel } from '../src/model/agreement';
describe('F10 kappa of exactly zero', () => {
  it('one coder never used the category: kappa 0 is labelled gering, not schlecht', () => {
    const k = cohenKappa({ both: 0, onlyA: 0, onlyB: 1, neither: 2 })!; // textbook value: 0
    expect(k).toBeGreaterThanOrEqual(0); // currently -3.3e-16
    expect(kappaLabel(k)).toBe('gering'); // currently 'schlecht'
  });
});

import { exportQdpx } from '../src/io/refi';
describe('F7b REFI round trip', () => {
  it('a coding without coder stays unassigned', () => {
    const p = createEmptyProject('RT');
    p.author = 'Anna';
    const c = addCode(p, { name: 'C' }).id;
    const d = addDocument(p, 'D', 'Eins zwei drei.').id;
    addSegment(p.segments, d, c, 0, 4); // no coderId
    const { project: q } = importQdpx(exportQdpx(p));
    expect(Object.values(q.segments)[0].coderId).toBeUndefined(); // currently a new coder named 'Anna' (or 'QualiCode' if no author)
    expect(Object.keys(q.coders)).toHaveLength(0);
  });
});
