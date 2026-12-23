// REFI-QDA, Untertitel, Variablen, Suche und Überschneidungen: Fälle, in denen Inhalte verloren gingen oder falsch zählten
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { exportQdpx, importQdpx } from '../src/io/refi';
import { cooccurrenceMatrix } from '../src/model/stats';
import { cuesToTranscript, parseSubtitles } from '../src/model/timecodes';
import { applyVariableImport, planVariableImport, variablesRows } from '../src/model/variables';
import { buildSearchRegExp, searchDocuments } from '../src/model/search';
import { addCode, addDocument, addDocumentGroup, createEmptyProject } from '../src/model/projectOps';
import { segmentAdder } from '../src/model/segments';
import { wordCount } from '../src/model/stats';
import { createSampleProject } from '../src/model/sample';
import { openProject, setRetrieval, update, useStore } from '../src/store/store';
import { decimal, _setLangForTests } from '../src/i18n';

const u8 = (s: string) => new Uint8Array(strToU8(s));
const qde = (data: Uint8Array) => new DOMParser().parseFromString(strFromU8(unzipSync(data)['project.qde']), 'application/xml').documentElement;

describe('REFI-QDA', () => {
  it('Export hält die Reihenfolge des Schemas ein (Notizen vor Untercodes und Variablen)', () => {
    const p = createSampleProject();
    for (const c of Object.values(p.codes)) c.memo = 'Memo';
    for (const d of Object.values(p.documents)) d.memo = 'Memo';
    const root = qde(exportQdpx(p));
    const order = (el: Element) => Array.from(el.children).map((c) => c.localName).filter((x, i, all) => x !== all[i - 1]);
    for (const c of Array.from(root.getElementsByTagName('Code'))) expect(['Description', 'NoteRef', 'Code'].filter((x) => order(c).includes(x))).toEqual(order(c));
    for (const s of Array.from(root.getElementsByTagName('TextSource'))) expect(['PlainTextSelection', 'NoteRef', 'VariableValue'].filter((x) => order(s).includes(x))).toEqual(order(s));
  });

  it('ohne Codes kein leeres Codebuch; unzulässige Zeichen entfallen', () => {
    const p = createEmptyProject('leer');
    p.memo = 'a\uFFFEb\uFFFF \uD83D c 😀';
    const data = exportQdpx(p);
    expect(qde(data).getElementsByTagName('Codes')).toHaveLength(0);
    expect(importQdpx(data).project.memo).toBe('ab  c 😀');
  });

  it('Positionen stimmen auch mit Emojis', () => {
    const p = createEmptyProject('emoji');
    const c = addCode(p, { name: 'C' });
    const d = addDocument(p, 'D', '😀 eins 😀 zwei');
    segmentAdder(p.segments)(d.id, c.id, 11, 15);
    const back = importQdpx(exportQdpx(p)).project;
    const s = Object.values(back.segments)[0];
    expect(back.documents[s.documentId].text.slice(s.start, s.end)).toBe(d.text.slice(11, 15));
  });

  it('Import liest Notizen aus Textdateien und an Codierungen und nennt, was fehlt', () => {
    const g = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
    const xml = `<?xml version="1.0"?><Project xmlns="urn:QDA-XML:project:1.0" name="X"><CodeBook><Codes><Code guid="${g(1)}" name="C" isCodable="true"><NoteRef targetGUID="${g(2)}"/></Code></Codes></CodeBook>
      <Sources><TextSource guid="${g(3)}" name="D"><PlainTextContent>Hallo Welt</PlainTextContent><PlainTextSelection guid="${g(4)}" startPosition="0" endPosition="5"><Coding guid="${g(5)}"><CodeRef targetGUID="${g(1)}"/><NoteRef targetGUID="${g(6)}"/></Coding><NoteRef targetGUID="${g(7)}"/></PlainTextSelection><Coding guid="${g(8)}"><CodeRef targetGUID="${g(1)}"/></Coding></TextSource></Sources>
      <Notes><Note guid="${g(2)}" plainTextPath="internal://${g(2)}.txt"/><Note guid="${g(6)}"><PlainTextContent>zur Codierung</PlainTextContent></Note><Note guid="${g(7)}"><PlainTextContent>zur Stelle</PlainTextContent></Note><Note guid="${g(9)}"/></Notes></Project>`;
    const { project, warnings } = importQdpx(zipSync({ 'project.qde': u8(xml), [`sources/${g(2)}.txt`]: u8('\uFEFFCode-Memo') }));
    expect(Object.values(project.codes)[0].memo).toBe('Code-Memo');
    expect(Object.values(project.segments)[0].comment).toBe('zur Stelle\n\nzur Codierung');
    expect(warnings).toHaveLength(2);
  });
});

describe('Untertitel', () => {
  const vtt = (body: string) => cuesToTranscript(parseSubtitles(`WEBVTT\n\n00:00:00.000 --> 00:00:02.000\n${body}\n`)).replace(/ #.*?#/g, '');
  it('zwei Personen in einem Abschnitt', () => {
    expect(vtt('<v Anna>Hallo</v>\n<v Bob>Guten Tag</v>')).toBe('Anna: Hallo\nBob: Guten Tag');
    expect(vtt('Anna: Hallo\nBob: Tag')).toBe('Anna: Hallo\nBob: Tag');
    expect(vtt('- Hallo\n- Tag')).toBe('- Hallo - Tag');
  });
  it('nur echte Auszeichnungen entfallen', () => {
    expect(vtt('wenn a < b und c > d gilt')).toBe('wenn a < b und c > d gilt');
    expect(vtt('<i>kursiv</i> <c.gelb>gelb</c> <00:00:01.000>Zeit <font color="red">rot</font>')).toBe('kursiv gelb Zeit rot');
  });
  it('Fortsetzungszeilen gehören zur Person davor', () => {
    expect(vtt('<v Anna>Hallo,\nwie geht es?</v>')).toBe('Anna: Hallo, wie geht es?');
  });
});

describe('Variablen: gleichnamige Dokumente', () => {
  const setup = () => {
    const p = createEmptyProject('v');
    p.variableNames = ['Alter'];
    const [a, b] = ['A', 'B'].map((n) => addDocumentGroup(p, n));
    const d1 = addDocument(p, 'Interview 1', 'x');
    const d2 = addDocument(p, 'Interview 1', 'y');
    Object.assign(d1, { groupId: a.id, variables: { Alter: '30' } });
    Object.assign(d2, { groupId: b.id, variables: { Alter: '50' } });
    return { p, d1, d2 };
  };
  it('Export und unveränderter Import ändern nichts', () => {
    const { p } = setup();
    expect(planVariableImport(p, variablesRows(p, 'Dokument')).changes).toBe(0);
  });
  it('geänderte Werte landen beim richtigen Dokument; Uneindeutiges wird genannt', () => {
    const { p, d1, d2 } = setup();
    const rows = variablesRows(p, 'Dokument');
    rows[2][1] = '51';
    applyVariableImport(p, planVariableImport(p, rows));
    expect([p.documents[d1.id].variables.Alter, p.documents[d2.id].variables.Alter].sort()).toEqual(['30', '51']);
    const plan = planVariableImport(p, rows.slice(0, 2));
    expect(plan.ambiguous).toEqual(['Interview 1']);
    expect(plan.changes).toBe(0);
  });
});

describe('Suche und Zählen', () => {
  it('zählt alle Treffer', () => {
    const p = createEmptyProject('s');
    const docs = [addDocument(p, 'A', 'die '.repeat(6000)), addDocument(p, 'B', 'die '.repeat(100))];
    expect(searchDocuments(docs, 'die')).toHaveLength(6100);
  });
  it('ungültiger regulärer Ausdruck ist erkennbar', () => {
    expect(buildSearchRegExp('(abc', { regex: true })).toBeNull();
    expect(buildSearchRegExp('(abc')).not.toBeNull();
  });
  it('Wörter mit kombinierenden Zeichen sind ein Wort', () => {
    expect(wordCount('हिन्दी भाषा')).toBe(2);
    expect(wordCount('scho\u0308n')).toBe(1);
  });
  it('Zahlen folgen der Sprache', () => {
    expect(decimal(1234.5, 2)).toBe('1234,50');
    _setLangForTests('en');
    expect(decimal(0.625, 3)).toBe('0.625');
    _setLangForTests('de');
  });
});

describe('Überschneidungen', () => {
  it('Ober × Unter zählt ein Segmentpaar einmal', () => {
    const p = createEmptyProject('c');
    const ober = addCode(p, { name: 'Ober' });
    const unter = addCode(p, { name: 'Unter', parentId: ober.id });
    const d = addDocument(p, 'D', 'eins zwei drei');
    const add = segmentAdder(p.segments);
    add(d.id, unter.id, 0, 8, '', 'x');
    add(d.id, unter.id, 5, 14, '', 'y');
    expect(Object.keys(p.segments)).toHaveLength(2);
    const m = cooccurrenceMatrix(p, [ober.id, unter.id], [d.id], true, 'overlap');
    expect(m[0][1]).toBe(1);
    expect(m[1][0]).toBe(1);
  });
});

describe('Segmentliste: Dokumentfilter', () => {
  it('vergisst gelöschte Dokumente', () => {
    const p = createEmptyProject('r');
    const [a, b, , ] = ['A', 'B', 'C', 'D'].map((n) => addDocument(p, n, n));
    openProject(p);
    setRetrieval({ documentIds: [a.id, b.id] });
    update('löschen', (x) => void delete x.documents[b.id]);
    expect(useStore.getState().retrieval.documentIds).toEqual([a.id]);
    update('löschen', (x) => void delete x.documents[a.id]);
    expect(useStore.getState().retrieval.documentIds).toBeNull();
  });
});
