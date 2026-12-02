import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { useStore, openProject, setPending, setRetrieval } from '../src/store/store';
import { createEmptyProject, addCode, addDocument } from '../src/model/projectOps';
import { addSegment } from '../src/model/segments';
import { getCoderIdentity } from '../src/io/participant';
import { ensureCoder } from '../src/model/coders';
import * as A from '../src/store/actions';

function setup(text: string) {
  const p = createEmptyProject('Probe');
  const doc = addDocument(p, 'Interview', text);
  const code = addCode(p, { name: 'Belastung' });
  const me = ensureCoder(p, getCoderIdentity()).id;
  openProject(p);
  return { docId: doc.id, codeId: code.id, me };
}

describe('Segmentgrenzen anpassen', () => {
  it('„Grenzen an Markierung anpassen“ vereinigt mit einer berührten Codierung desselben Codes (keine Doppelzählung)', () => {
    const text = 'Erster Satz hier.\nZweiter Satz hier.\nDritter Satz hier.';
    const { docId, codeId, me } = setup(text);
    const p0 = useStore.getState().project!;
    const segs = { ...p0.segments };
    // zwei eigene Codierungen desselben Codes: Absatz 1 und Absatz 3
    let first = '';
    useStore.setState({
      project: {
        ...p0,
        segments: (() => {
          first = addSegment(segs, docId, codeId, 0, 17, '', me)!;
          addSegment(segs, docId, codeId, 37, text.length, '', me);
          return segs;
        })(),
      },
    });
    // Segment 1 auf Absatz 1–3 erweitern (wie im Detailbereich nach neuer Markierung)
    A.setSegmentRange(first, 0, text.length);
    const mine = Object.values(useStore.getState().project!.segments).filter((s) => s.codeId === codeId && s.coderId === me);
    // Erwartet: wie beim Codieren (addSegment) zu EINER Codierung vereinigt
    expect(mine.length).toBe(1);
  });
});

describe('Markierung nach „Text bearbeiten“', () => {
  it('eine offene Markierung zeigt nach dem Bearbeiten des Textes nicht auf andere Wörter', () => {
    const text = 'Am Anfang war alles gut. Dann kam der Stress.';
    const { docId, codeId } = setup(text);
    const start = text.indexOf('Stress');
    setPending({ documentId: docId, start, end: start + 'Stress'.length });
    // Text davor ergänzt (Tippfehler korrigiert, Pseudonym eingesetzt …)
    A.setDocumentText(docId, `[Name entfernt]: ${text}`);
    // danach Klick auf einen Code im Baum → applyCode mit der gespeicherten Markierung
    const segId = A.applyCode(codeId);
    const p = useStore.getState().project!;
    if (segId) {
      const s = p.segments[segId];
      // Erwartet: entweder keine Codierung (Markierung verworfen) oder genau „Stress“
      expect(p.documents[docId].text.slice(s.start, s.end)).toBe('Stress');
    } else {
      expect(useStore.getState().pending).toBeNull();
    }
  });
});

describe('Variablen umbenennen/entfernen und Fallauswahl der Segmentliste', () => {
  it('Umbenennen einer Variablen führt die Bedingung in der Segmentliste mit', () => {
    const { docId } = setup('Text');
    A.addVariable('Alter');
    A.setDocumentVariable(docId, 'Alter', '38');
    setRetrieval({ variables: [{ name: 'Alter', op: '=', value: '38' }] });
    expect(A.renameVariableTo('Alter', 'Lebensalter')).toBe(true);
    const names = useStore.getState().retrieval.variables.map((v) => v.name);
    // Erwartet: Bedingung folgt der Umbenennung (oder wird entfernt) – nicht still auf eine Variable, die es nicht mehr gibt
    expect(names.every((n) => useStore.getState().project!.variableNames.includes(n))).toBe(true);
  });

  it('Entfernen einer Variablen entfernt ihre Bedingung aus der Segmentliste', () => {
    setup('Text');
    A.addVariable('Gruppe');
    setRetrieval({ variables: [{ name: 'Gruppe', op: '=', value: 'A' }] });
    A.removeVariable('Gruppe');
    expect(useStore.getState().retrieval.variables).toEqual([]);
  });
});
